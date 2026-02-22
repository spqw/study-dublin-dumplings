#!/usr/bin/env node
/**
 * Multi-Agent Orchestrator
 *
 * Coordinates multiple Claude agents to iteratively plan, implement, and refine
 * approaches toward a goal defined in PROMPT.md.
 *
 * Includes a built-in web dashboard for real-time monitoring of:
 * - Active commands and their output
 * - Command history (success/failure)
 * - Claude process count
 * - System RAM usage
 * - Live logs
 * - Zulip coordination status
 *
 * Usage:
 *   node orchestrator.mjs [options]
 *
 * Options:
 *   --max-hours <n>        Maximum runtime in hours (default: 8)
 *   --approaches <n>       Number of approaches per iteration (default: 7)
 *   --work-dir <path>      Base directory for approach implementations (default: ./approaches)
 *   --prompt-file <path>   Path to goal prompt file (default: ./PROMPT.md)
 *   --port <n>             Web dashboard port (default: 3847)
 *   --dry-run              Show what would be done without executing
 *   --no-zulip             Disable Zulip coordination
 */

import { spawn, execSync } from 'child_process';
import { mkdir, readFile, writeFile, appendFile, access } from 'fs/promises';
import { join, resolve, dirname, basename } from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { createServer } from 'http';
import { freemem, totalmem, cpus } from 'os';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ============================================================================
// Configuration
// ============================================================================

const CONFIG = {
  maxHours: parseFloat(process.argv.find((_, i, a) => a[i - 1] === '--max-hours') || '8'),
  numApproaches: parseInt(process.argv.find((_, i, a) => a[i - 1] === '--approaches') || '7'),
  workDir: process.argv.find((_, i, a) => a[i - 1] === '--work-dir') || './approaches',
  promptFile: process.argv.find((_, i, a) => a[i - 1] === '--prompt-file') || './PROMPT.md',
  dryRun: process.argv.includes('--dry-run'),
  projectKey: resolve(process.cwd()),
  agentName: `orchestrator-${process.pid}`,
  rateLimitWaitMs: 5 * 60 * 1000, // 5 minutes wait on rate limit
  maxRetries: 10,
  logFile: './.orchestrator/orchestrator.log',
  stateFile: './.orchestrator/orchestrator-state.json',
  webServerPort: parseInt(process.argv.find((_, i, a) => a[i - 1] === '--port') || '3847'),
  // Zulip configuration - inline with hardcoded defaults
  zulip: {
    enabled: !process.argv.includes('--no-zulip'),
    site: process.env.ZULIP_SITE || 'https://146.59.228.144:8443',
    botEmail: process.env.ZULIP_BOT_EMAIL || 'claude-bot@zulip.local',
    apiKey: process.env.ZULIP_BOT_API_KEY || '4pzcV6APk3CAzgrHDyEQKbPPyo0hzjRW',
    // Stream per repo - uses env var or defaults to repo name
    stream: process.env.ZULIP_STREAM || basename(resolve(process.cwd())),
    zulipDir: '/home/ubuntu/code/study-zulip',
    dockerComposeDir: '/home/ubuntu/code/study-zulip/docker/docker-zulip',
  },
};

const startTime = Date.now();
const maxEndTime = startTime + (CONFIG.maxHours * 60 * 60 * 1000);

// ============================================================================
// Logging
// ============================================================================

async function log(level, message, data = {}) {
  const timestamp = new Date().toISOString();
  const elapsed = ((Date.now() - startTime) / 1000 / 60).toFixed(1);
  const logLine = `[${timestamp}] [${elapsed}m] [${level}] ${message}` +
    (Object.keys(data).length ? ` ${JSON.stringify(data)}` : '');

  console.log(logLine);
  await appendFile(CONFIG.logFile, logLine + '\n').catch(() => {});

  // Track for web dashboard
  addLogEntry(level, message, data);

  // Send important logs to Zulip (ERROR, WARN, and key INFO messages)
  if (zulipConnected && (level === 'ERROR' || level === 'WARN' ||
      (level === 'INFO' && (
        message.includes('iteration') ||
        message.includes('approach') ||
        message.includes('Orchestrator') ||
        message.includes('commit')
      )))) {
    const emoji = level === 'ERROR' ? '🔴' : level === 'WARN' ? '🟡' : '🔵';
    sendZulipMessage('logs',
      `${emoji} **[${level}]** ${message}` +
      (Object.keys(data).length ? `\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\`` : ''),
      { level, elapsed: parseFloat(elapsed) }
    ).catch(() => {}); // Fire and forget, don't block on Zulip
  }
}

// ============================================================================
// State Management
// ============================================================================

let state = {
  iteration: 0,
  totalApproachesGenerated: 0,
  totalCommits: 0,
  approaches: [],
  reports: [],
  errors: [],
  lastCheckpoint: null,
};

// ============================================================================
// Command Tracking (for web dashboard)
// ============================================================================

const commandTracker = {
  activeCommands: new Map(),
  commandHistory: [],
  logs: [],
  maxLogs: 500,
  maxHistory: 100,
  sseClients: new Set(),
};

function trackCommand(id, info) {
  const command = {
    id,
    ...info,
    startTime: Date.now(),
    status: 'running',
    output: '',
    error: null,
  };
  commandTracker.activeCommands.set(id, command);
  broadcastSSE({ type: 'command_start', command });
  return command;
}

function updateCommand(id, updates) {
  const command = commandTracker.activeCommands.get(id);
  if (command) {
    Object.assign(command, updates);
    if (updates.output) {
      command.output += updates.output;
    }
    broadcastSSE({ type: 'command_update', id, updates });
  }
}

function finishCommand(id, status, error = null) {
  const command = commandTracker.activeCommands.get(id);
  if (command) {
    command.status = status;
    command.error = error;
    command.endTime = Date.now();
    command.duration = command.endTime - command.startTime;
    commandTracker.activeCommands.delete(id);
    commandTracker.commandHistory.unshift(command);
    if (commandTracker.commandHistory.length > commandTracker.maxHistory) {
      commandTracker.commandHistory.pop();
    }
    broadcastSSE({ type: 'command_finish', command });
  }
}

function addLogEntry(level, message, data = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    elapsed: ((Date.now() - startTime) / 1000 / 60).toFixed(1),
    level,
    message,
    data,
  };
  commandTracker.logs.unshift(entry);
  if (commandTracker.logs.length > commandTracker.maxLogs) {
    commandTracker.logs.pop();
  }
  broadcastSSE({ type: 'log', entry });
}

function broadcastSSE(data) {
  const message = `data: ${JSON.stringify(data)}\n\n`;
  for (const client of commandTracker.sseClients) {
    try {
      client.write(message);
    } catch {
      commandTracker.sseClients.delete(client);
    }
  }
}

async function loadState() {
  try {
    const data = await readFile(CONFIG.stateFile, 'utf-8');
    state = { ...state, ...JSON.parse(data) };
    await log('INFO', 'Loaded existing state', { iteration: state.iteration });
  } catch {
    await log('INFO', 'Starting fresh state');
  }
}

async function saveState() {
  state.lastCheckpoint = new Date().toISOString();
  await writeFile(CONFIG.stateFile, JSON.stringify(state, null, 2));
}

// ============================================================================
// Process Execution
// ============================================================================

function shouldContinue() {
  return Date.now() < maxEndTime;
}

function getRemainingTime() {
  return Math.max(0, maxEndTime - Date.now());
}

async function runClaude(prompt, options = {}) {
  const {
    cwd = process.cwd(),
    skipPermissions = true,
    timeout = 30 * 60 * 1000, // 30 minutes default
    retryOnRateLimit = true,
  } = options;

  let attempt = 0;

  while (attempt < CONFIG.maxRetries && shouldContinue()) {
    attempt++;

    try {
      const result = await executeClaudeProcess(prompt, { cwd, skipPermissions, timeout });
      return result;
    } catch (error) {
      if (error.message.includes('rate limit') || error.message.includes('429')) {
        if (retryOnRateLimit) {
          await log('WARN', `Rate limited, waiting ${CONFIG.rateLimitWaitMs / 1000}s before retry`, { attempt });
          await sleep(CONFIG.rateLimitWaitMs);
          continue;
        }
      }

      if (error.message.includes('timeout')) {
        await log('WARN', 'Claude process timed out', { attempt, cwd });
        continue;
      }

      state.errors.push({
        timestamp: new Date().toISOString(),
        error: error.message,
        prompt: prompt.substring(0, 100)
      });
      await saveState();
      throw error;
    }
  }

  throw new Error(`Failed after ${attempt} attempts`);
}

function executeClaudeProcess(prompt, { cwd, skipPermissions, timeout }) {
  return new Promise((resolve, reject) => {
    const args = ['--print'];
    if (skipPermissions) {
      args.unshift('--dangerously-skip-permissions');
    }

    const commandId = `claude-${randomUUID().substring(0, 8)}`;
    const promptPreview = prompt.substring(0, 100).replace(/\n/g, ' ');

    if (CONFIG.dryRun) {
      console.log(`[DRY RUN] claude ${args.join(' ')} -p "${prompt.substring(0, 50)}..." in ${cwd}`);
      resolve('[DRY RUN] Would execute claude command');
      return;
    }

    // Track this command
    trackCommand(commandId, {
      type: 'claude',
      name: promptPreview,
      cwd,
    });

    // Pass Zulip environment to child Claude processes
    const childEnv = {
      ...process.env,
      AGENT_NAME: CONFIG.agentName,
      // Zulip coordination for child agents
      ZULIP_SITE: CONFIG.zulip.site,
      ZULIP_BOT_EMAIL: CONFIG.zulip.botEmail,
      ZULIP_BOT_API_KEY: CONFIG.zulip.apiKey,
      ZULIP_STREAM: CONFIG.zulip.stream,
      ZULIP_PROJECT: CONFIG.projectKey.split('/').pop(),
      ZULIP_SESSION_ID: zulipSessionId || '',
      PYTHONPATH: `${CONFIG.zulip.zulipDir}:${process.env.PYTHONPATH || ''}`,
    };

    const proc = spawn('claude', args, {
      cwd,
      shell: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: childEnv,
    });

    let stdout = '';
    let stderr = '';
    let timeoutId;

    if (timeout) {
      timeoutId = setTimeout(() => {
        proc.kill('SIGTERM');
        finishCommand(commandId, 'error', 'Process timed out');
        reject(new Error('timeout'));
      }, timeout);
    }

    proc.stdout.on('data', (data) => {
      const chunk = data.toString();
      stdout += chunk;
      updateCommand(commandId, { output: chunk });
    });

    proc.stderr.on('data', (data) => {
      const chunk = data.toString();
      stderr += chunk;
      updateCommand(commandId, { output: chunk });
      // Check for rate limit indicators
      if (chunk.includes('rate limit') || chunk.includes('429')) {
        proc.kill('SIGTERM');
        finishCommand(commandId, 'error', 'Rate limited');
        reject(new Error('rate limit'));
      }
    });

    proc.stdin.write(prompt);
    proc.stdin.end();

    proc.on('close', (code) => {
      if (timeoutId) clearTimeout(timeoutId);

      if (code === 0) {
        finishCommand(commandId, 'success');
        resolve(stdout);
      } else {
        finishCommand(commandId, 'error', `Exit code ${code}: ${stderr.substring(0, 500)}`);
        reject(new Error(`Claude exited with code ${code}: ${stderr}`));
      }
    });

    proc.on('error', (err) => {
      if (timeoutId) clearTimeout(timeoutId);
      finishCommand(commandId, 'error', err.message);
      reject(err);
    });
  });
}

async function runCommand(command, cwd = process.cwd()) {
  const commandId = `cmd-${randomUUID().substring(0, 8)}`;

  if (CONFIG.dryRun) {
    console.log(`[DRY RUN] ${command} in ${cwd}`);
    return '[DRY RUN]';
  }

  trackCommand(commandId, {
    type: 'shell',
    name: command.substring(0, 100),
    cwd,
  });

  try {
    const result = execSync(command, { cwd, encoding: 'utf-8', timeout: 60000 });
    finishCommand(commandId, 'success');
    return result;
  } catch (error) {
    finishCommand(commandId, 'error', error.message);
    await log('ERROR', `Command failed: ${command}`, { error: error.message });
    throw error;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ============================================================================
// Zulip Coordination Management (Inline)
// ============================================================================

let zulipConnected = false;
let zulipSessionId = null;
let lastUserMessagePoll = new Date();

async function ensureZulipRunning() {
  if (!CONFIG.zulip.enabled) {
    await log('INFO', 'Zulip coordination disabled (--no-zulip flag)');
    return false;
  }

  await log('INFO', 'Checking Zulip server status...');

  // Check if Zulip is responding
  try {
    const result = execSync(
      `curl -sk --max-time 5 "${CONFIG.zulip.site}/health" 2>/dev/null || echo "failed"`,
      { encoding: 'utf-8', timeout: 10000 }
    );

    if (!result.includes('failed')) {
      await log('INFO', 'Zulip is already running', { site: CONFIG.zulip.site });
      zulipConnected = true;
      // Ensure stream exists for this repo
      await ensureZulipStream();
      return true;
    }
  } catch {
    // Continue to start Zulip
  }

  await log('INFO', 'Starting Zulip server via docker compose...');

  if (CONFIG.dryRun) {
    console.log('[DRY RUN] Would start Zulip server');
    return false;
  }

  try {
    execSync(`cd "${CONFIG.zulip.dockerComposeDir}" && sudo docker compose up -d`, {
      encoding: 'utf-8',
      timeout: 30000,
      stdio: 'pipe',
    });

    // Wait for Zulip to be ready (max 120 seconds)
    const maxAttempts = 24;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await sleep(5000);
      try {
        const check = execSync(
          `curl -sk --max-time 5 "${CONFIG.zulip.site}/health" 2>/dev/null || echo "failed"`,
          { encoding: 'utf-8', timeout: 10000 }
        );
        if (!check.includes('failed')) {
          await log('INFO', 'Zulip is now running');
          zulipConnected = true;
          await ensureZulipStream();
          return true;
        }
      } catch {
        // Continue waiting
      }
      await log('INFO', `Waiting for Zulip... (${attempt + 1}/${maxAttempts})`);
    }

    await log('ERROR', 'Zulip failed to start within timeout');
    return false;
  } catch (error) {
    await log('ERROR', 'Failed to start Zulip', { error: error.message });
    return false;
  }
}

async function ensureZulipStream() {
  if (!zulipConnected || CONFIG.dryRun) return;

  try {
    const curlCmd = `curl -sk -X POST "${CONFIG.zulip.site}/api/v1/users/me/subscriptions" ` +
      `-u "${CONFIG.zulip.botEmail}:${CONFIG.zulip.apiKey}" ` +
      `-d "subscriptions=[{\\"name\\": \\"${CONFIG.zulip.stream}\\", \\"description\\": \\"Orchestrator for ${CONFIG.zulip.stream}\\"}]"`;

    execSync(curlCmd, { encoding: 'utf-8', timeout: 10000, stdio: 'pipe' });
    await log('INFO', 'Ensured Zulip stream exists', { stream: CONFIG.zulip.stream });
  } catch (error) {
    await log('WARN', 'Failed to ensure Zulip stream', { error: error.message });
  }
}

async function sendZulipMessage(topic, content, metadata = {}) {
  if (!zulipConnected || CONFIG.dryRun) {
    return null;
  }

  try {
    const projectName = CONFIG.projectKey.split('/').pop();
    const fullTopic = topic.startsWith('orchestrator/') ? topic : `orchestrator/${projectName}/${topic}`;

    // Build metadata block
    const metaLines = [
      `agent: ${CONFIG.agentName}`,
      `project: ${projectName}`,
      `timestamp: ${new Date().toISOString()}`,
      ...Object.entries(metadata).map(([k, v]) => `${k}: ${JSON.stringify(v)}`),
    ];
    const metaBlock = '```coord\n' + metaLines.join('\n') + '\n```';

    const message = `${content}\n\n${metaBlock}`;

    const curlCmd = `curl -sk -X POST "${CONFIG.zulip.site}/api/v1/messages" ` +
      `-u "${CONFIG.zulip.botEmail}:${CONFIG.zulip.apiKey}" ` +
      `-d "type=stream" ` +
      `-d "to=${CONFIG.zulip.stream}" ` +
      `-d "topic=${encodeURIComponent(fullTopic)}" ` +
      `-d "content=${encodeURIComponent(message)}"`;

    const result = execSync(curlCmd, { encoding: 'utf-8', timeout: 10000, stdio: 'pipe' });
    const parsed = JSON.parse(result);

    if (parsed.result !== 'success') {
      await log('WARN', 'Zulip message send failed', { error: parsed.msg });
      return null;
    }

    return parsed.id;
  } catch (error) {
    await log('WARN', 'Failed to send Zulip message', { error: error.message });
    return null;
  }
}

async function getZulipMessages(topic, limit = 50) {
  if (!zulipConnected) {
    return [];
  }

  try {
    const projectName = CONFIG.projectKey.split('/').pop();
    const fullTopic = topic.startsWith('orchestrator/') ? topic : `orchestrator/${projectName}/${topic}`;

    const narrow = JSON.stringify([
      { operator: 'stream', operand: CONFIG.zulip.stream },
      { operator: 'topic', operand: fullTopic },
    ]);

    const curlCmd = `curl -sk -G "${CONFIG.zulip.site}/api/v1/messages" ` +
      `-u "${CONFIG.zulip.botEmail}:${CONFIG.zulip.apiKey}" ` +
      `--data-urlencode "narrow=${narrow}" ` +
      `-d "anchor=newest" ` +
      `-d "num_before=${limit}" ` +
      `-d "num_after=0"`;

    const result = execSync(curlCmd, { encoding: 'utf-8', timeout: 10000, stdio: 'pipe' });
    const parsed = JSON.parse(result);

    if (parsed.result !== 'success') {
      return [];
    }

    return parsed.messages || [];
  } catch {
    return [];
  }
}

// Zulip Announcement Functions

async function announceOrchestratorStart() {
  zulipSessionId = randomUUID().substring(0, 8);

  await sendZulipMessage('session',
    `**Orchestrator Started**\n` +
    `- Session ID: \`${zulipSessionId}\`\n` +
    `- Max Hours: ${CONFIG.maxHours}\n` +
    `- Approaches per iteration: ${CONFIG.numApproaches}\n` +
    `- Dashboard: http://localhost:${CONFIG.webServerPort}\n` +
    `- Work directory: \`${CONFIG.workDir}\``,
    { type: 'session_start', sessionId: zulipSessionId }
  );
}

async function announceOrchestratorStop(reason = 'completed') {
  await sendZulipMessage('session',
    `**Orchestrator Stopped**\n` +
    `- Session ID: \`${zulipSessionId}\`\n` +
    `- Reason: ${reason}\n` +
    `- Total iterations: ${state.iteration}\n` +
    `- Total approaches: ${state.totalApproachesGenerated}\n` +
    `- Total commits: ${state.totalCommits}`,
    { type: 'session_stop', sessionId: zulipSessionId, reason }
  );
}

async function announceIterationStart(iteration, goal) {
  await sendZulipMessage('iterations',
    `**Iteration ${iteration} Started**\n` +
    `Goal preview: ${goal.substring(0, 200).replace(/\n/g, ' ')}...`,
    { type: 'iteration_start', iteration }
  );
}

async function announceIterationEnd(iteration, stats) {
  await sendZulipMessage('iterations',
    `**Iteration ${iteration} Completed**\n` +
    `- Approaches: ${stats.total}\n` +
    `- Successful: ${stats.successful}\n` +
    `- Failed: ${stats.failed}`,
    { type: 'iteration_end', iteration, ...stats }
  );
}

async function announceApproachStart(approach, index, approachDir) {
  await sendZulipMessage(`approaches/approach-${index + 1}`,
    `**Starting Approach ${index + 1}**\n` +
    `- Title: ${approach.title}\n` +
    `- Directory: \`${approachDir}\`\n` +
    `- Description: ${approach.description.substring(0, 200)}...`,
    { type: 'approach_start', index, title: approach.title, dir: approachDir }
  );
}

async function announceApproachEnd(approach, index, status, error = null) {
  const statusEmoji = status === 'completed' ? '✅' : '❌';
  await sendZulipMessage(`approaches/approach-${index + 1}`,
    `${statusEmoji} **Approach ${index + 1} ${status}**\n` +
    `- Title: ${approach.title}` +
    (error ? `\n- Error: ${error}` : ''),
    { type: 'approach_end', index, title: approach.title, status, error }
  );
}

async function reserveFilesViaZulip(paths, agentName, reason) {
  if (!zulipConnected) return null;

  await sendZulipMessage('file-locks',
    `**FILE LOCK** by \`${agentName}\`\n` +
    `- Paths: ${paths.map(p => `\`${p}\``).join(', ')}\n` +
    `- Reason: ${reason}`,
    { type: 'file_lock', agent: agentName, paths, reason }
  );

  return randomUUID().substring(0, 8);
}

async function releaseFilesViaZulip(paths, agentName) {
  if (!zulipConnected) return;

  await sendZulipMessage('file-locks',
    `**FILE UNLOCK** by \`${agentName}\`\n` +
    `- Paths: ${paths.map(p => `\`${p}\``).join(', ')}`,
    { type: 'file_unlock', agent: agentName, paths }
  );
}

// ============================================================================
// User Guidance Feature
// ============================================================================

async function pollUserMessages() {
  if (!zulipConnected) return [];

  const messages = await getZulipMessages('user-guidance', 10);
  return messages.filter(m =>
    m.sender_email !== CONFIG.zulip.botEmail &&
    new Date(m.timestamp * 1000) > lastUserMessagePoll
  );
}

async function processUserGuidance(message) {
  if (!message || !message.content) return;

  await log('INFO', 'Processing user guidance message', {
    sender: message.sender_email,
    content: message.content.substring(0, 100)
  });

  // Read current PROMPT.md
  const promptPath = resolve(CONFIG.projectKey, CONFIG.promptFile);
  let currentPrompt;
  try {
    currentPrompt = await readFile(promptPath, 'utf-8');
  } catch {
    currentPrompt = '# Goal\n\nNo goal defined yet.';
  }

  // Use Claude to interpret the user guidance and suggest PROMPT.md changes
  const analysisPrompt = `You are analyzing user guidance for an orchestrator that works toward goals in PROMPT.md.

CURRENT PROMPT.md CONTENT:
\`\`\`
${currentPrompt}
\`\`\`

USER GUIDANCE MESSAGE:
"${message.content}"

TASK:
1. Analyze what the user is asking for
2. Determine if PROMPT.md should be modified based on this guidance
3. If changes are needed, provide the COMPLETE new PROMPT.md content
4. If no changes needed, explain why

OUTPUT FORMAT (JSON):
{
  "analysis": "Brief analysis of the user's request",
  "shouldModify": true/false,
  "newPromptContent": "Complete new PROMPT.md content if shouldModify is true, otherwise null",
  "explanation": "Explanation of changes or why no changes were made"
}

Respond ONLY with valid JSON.`;

  try {
    const response = await runClaude(analysisPrompt, {
      skipPermissions: true,
      timeout: 5 * 60 * 1000,
    });

    // Parse response
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('No JSON found in response');
    }

    const result = JSON.parse(jsonMatch[0]);

    // Post analysis back to Zulip
    await sendZulipMessage('user-guidance',
      `**Guidance Processed**\n\n` +
      `**Analysis:** ${result.analysis}\n\n` +
      `**Action:** ${result.shouldModify ? 'PROMPT.md will be updated' : 'No changes needed'}\n\n` +
      `**Explanation:** ${result.explanation}`,
      { type: 'guidance_response', shouldModify: result.shouldModify }
    );

    // Apply changes if needed
    if (result.shouldModify && result.newPromptContent) {
      await writeFile(promptPath, result.newPromptContent, 'utf-8');
      await log('INFO', 'PROMPT.md updated based on user guidance', {
        length: result.newPromptContent.length
      });

      await sendZulipMessage('user-guidance',
        `✅ **PROMPT.md Updated**\n\n` +
        `Changes will take effect at the next planning phase.\n\n` +
        `\`\`\`markdown\n${result.newPromptContent.substring(0, 500)}...\n\`\`\``,
        { type: 'prompt_updated' }
      );
    }

  } catch (error) {
    await log('ERROR', 'Failed to process user guidance', { error: error.message });
    await sendZulipMessage('user-guidance',
      `❌ **Failed to process guidance**\n\nError: ${error.message}`,
      { type: 'guidance_error', error: error.message }
    );
  }

  // Update poll timestamp
  lastUserMessagePoll = new Date();
}

async function checkUserGuidance() {
  if (!zulipConnected) return;

  try {
    const messages = await pollUserMessages();
    for (const message of messages) {
      await processUserGuidance(message);
    }
  } catch (error) {
    await log('WARN', 'Error checking user guidance', { error: error.message });
  }
}

// ============================================================================
// Agent Mail Management
// ============================================================================

let agentMailProcess = null;

async function startAgentMail() {
  await log('INFO', 'Starting MCP Agent Mail in background');

  if (CONFIG.dryRun) {
    console.log('[DRY RUN] Would start agent mail server');
    return;
  }

  // Check if agent mail is already running
  try {
    const check = execSync('pgrep -f "agent-mail" || true', { encoding: 'utf-8' });
    if (check.trim()) {
      await log('INFO', 'Agent Mail already running');
      return;
    }
  } catch {
    // Continue to start
  }

  agentMailProcess = spawn('npx', ['@anthropic/agent-mail', 'serve'], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });

  agentMailProcess.unref();

  // Wait for startup
  await sleep(3000);
  await log('INFO', 'Agent Mail started', { pid: agentMailProcess.pid });
}

async function stopAgentMail() {
  if (agentMailProcess) {
    agentMailProcess.kill();
    await log('INFO', 'Agent Mail stopped');
  }
}

// ============================================================================
// Web Dashboard Server
// ============================================================================

let webServer = null;

function getSystemStats() {
  const free = freemem();
  const total = totalmem();
  const used = total - free;

  // Count Claude processes
  let claudeProcessCount = 0;
  try {
    const result = execSync('pgrep -fc "claude" || echo 0', { encoding: 'utf-8', timeout: 5000 });
    claudeProcessCount = parseInt(result.trim()) || 0;
  } catch {
    claudeProcessCount = 0;
  }

  return {
    memory: {
      total: total,
      used: used,
      free: free,
      percentUsed: ((used / total) * 100).toFixed(1),
    },
    cpuCount: cpus().length,
    claudeProcesses: claudeProcessCount,
    uptime: Date.now() - startTime,
    remainingTime: getRemainingTime(),
    zulip: {
      connected: zulipConnected,
      sessionId: zulipSessionId,
      stream: CONFIG.zulip.stream,
      site: CONFIG.zulip.site,
      enabled: CONFIG.zulip.enabled,
    },
  };
}

function getDashboardHTML() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Orchestrator Dashboard</title>
  <style>
    :root {
      --bg-primary: #0f172a;
      --bg-secondary: #1e293b;
      --bg-tertiary: #334155;
      --text-primary: #f1f5f9;
      --text-secondary: #94a3b8;
      --accent-blue: #3b82f6;
      --accent-green: #22c55e;
      --accent-yellow: #eab308;
      --accent-red: #ef4444;
      --accent-purple: #a855f7;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'SF Mono', 'Fira Code', 'Consolas', monospace;
      background: var(--bg-primary);
      color: var(--text-primary);
      min-height: 100vh;
      padding: 20px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 24px;
      padding-bottom: 16px;
      border-bottom: 1px solid var(--bg-tertiary);
    }
    .header h1 {
      font-size: 24px;
      font-weight: 600;
      background: linear-gradient(135deg, var(--accent-blue), var(--accent-purple));
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .connection-status {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      color: var(--text-secondary);
    }
    .connection-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--accent-red);
    }
    .connection-dot.connected { background: var(--accent-green); }
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 16px;
      margin-bottom: 24px;
    }
    .stat-card {
      background: var(--bg-secondary);
      border-radius: 12px;
      padding: 20px;
      border: 1px solid var(--bg-tertiary);
    }
    .stat-label {
      font-size: 12px;
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 8px;
    }
    .stat-value {
      font-size: 28px;
      font-weight: 700;
    }
    .stat-value.green { color: var(--accent-green); }
    .stat-value.blue { color: var(--accent-blue); }
    .stat-value.yellow { color: var(--accent-yellow); }
    .stat-value.red { color: var(--accent-red); }
    .stat-value.purple { color: var(--accent-purple); }
    .stat-sub {
      font-size: 11px;
      color: var(--text-secondary);
      margin-top: 4px;
    }
    .progress-bar {
      height: 6px;
      background: var(--bg-tertiary);
      border-radius: 3px;
      margin-top: 12px;
      overflow: hidden;
    }
    .progress-fill {
      height: 100%;
      background: linear-gradient(90deg, var(--accent-blue), var(--accent-purple));
      transition: width 0.3s ease;
    }
    .section {
      margin-bottom: 24px;
    }
    .section-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 12px;
    }
    .section-title {
      font-size: 14px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: var(--text-secondary);
    }
    .badge {
      background: var(--bg-tertiary);
      padding: 4px 10px;
      border-radius: 12px;
      font-size: 11px;
      font-weight: 600;
    }
    .badge.running { background: var(--accent-blue); }
    .badge.success { background: var(--accent-green); }
    .badge.error { background: var(--accent-red); }
    .command-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .command-item {
      background: var(--bg-secondary);
      border-radius: 8px;
      padding: 16px;
      border: 1px solid var(--bg-tertiary);
      transition: border-color 0.2s;
    }
    .command-item:hover { border-color: var(--accent-blue); }
    .command-item.running { border-left: 3px solid var(--accent-blue); }
    .command-item.success { border-left: 3px solid var(--accent-green); }
    .command-item.error { border-left: 3px solid var(--accent-red); }
    .command-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-bottom: 8px;
    }
    .command-name {
      font-weight: 600;
      font-size: 13px;
      word-break: break-all;
    }
    .command-meta {
      font-size: 11px;
      color: var(--text-secondary);
      display: flex;
      gap: 16px;
    }
    .command-output {
      margin-top: 12px;
      padding: 12px;
      background: var(--bg-primary);
      border-radius: 6px;
      font-size: 11px;
      max-height: 200px;
      overflow-y: auto;
      white-space: pre-wrap;
      word-break: break-all;
      color: var(--text-secondary);
    }
    .log-container {
      background: var(--bg-secondary);
      border-radius: 12px;
      border: 1px solid var(--bg-tertiary);
      max-height: 400px;
      overflow-y: auto;
    }
    .log-entry {
      padding: 8px 16px;
      border-bottom: 1px solid var(--bg-tertiary);
      font-size: 12px;
      display: flex;
      gap: 12px;
    }
    .log-entry:last-child { border-bottom: none; }
    .log-time {
      color: var(--text-secondary);
      white-space: nowrap;
      min-width: 80px;
    }
    .log-level {
      min-width: 50px;
      font-weight: 600;
    }
    .log-level.INFO { color: var(--accent-blue); }
    .log-level.WARN { color: var(--accent-yellow); }
    .log-level.ERROR { color: var(--accent-red); }
    .log-message { flex: 1; word-break: break-all; }
    .empty-state {
      text-align: center;
      padding: 40px;
      color: var(--text-secondary);
    }
    .approaches-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
      gap: 12px;
    }
    .approach-card {
      background: var(--bg-secondary);
      border-radius: 8px;
      padding: 16px;
      border: 1px solid var(--bg-tertiary);
    }
    .approach-card.completed { border-left: 3px solid var(--accent-green); }
    .approach-card.failed { border-left: 3px solid var(--accent-red); }
    .approach-card.in-progress { border-left: 3px solid var(--accent-blue); }
    .approach-title {
      font-weight: 600;
      font-size: 13px;
      margin-bottom: 4px;
    }
    .approach-status {
      font-size: 11px;
      color: var(--text-secondary);
    }
    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.5; }
    }
    .pulse { animation: pulse 2s infinite; }
    .prompt-editor-container {
      background: var(--bg-secondary);
      border-radius: 12px;
      border: 1px solid var(--bg-tertiary);
      padding: 16px;
    }
    .prompt-editor {
      width: 100%;
      min-height: 200px;
      max-height: 400px;
      background: var(--bg-primary);
      color: var(--text-primary);
      border: 1px solid var(--bg-tertiary);
      border-radius: 8px;
      padding: 12px;
      font-family: 'SF Mono', 'Fira Code', 'Consolas', monospace;
      font-size: 13px;
      line-height: 1.5;
      resize: vertical;
    }
    .prompt-editor:focus {
      outline: none;
      border-color: var(--accent-blue);
    }
    .prompt-actions {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-top: 12px;
    }
    .btn {
      padding: 8px 16px;
      border-radius: 6px;
      border: none;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.2s;
    }
    .btn-primary {
      background: var(--accent-blue);
      color: white;
    }
    .btn-primary:hover { background: #2563eb; }
    .btn-secondary {
      background: var(--bg-tertiary);
      color: var(--text-primary);
    }
    .btn-secondary:hover { background: #475569; }
    .btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .prompt-message {
      font-size: 12px;
      color: var(--text-secondary);
    }
    .prompt-message.success { color: var(--accent-green); }
    .prompt-message.error { color: var(--accent-red); }
  </style>
</head>
<body>
  <div class="header">
    <h1>Orchestrator Dashboard</h1>
    <div class="connection-status">
      <div class="connection-dot" id="connectionDot"></div>
      <span id="connectionText">Connecting...</span>
    </div>
  </div>

  <div class="stats-grid">
    <div class="stat-card">
      <div class="stat-label">Iteration</div>
      <div class="stat-value purple" id="statIteration">0</div>
      <div class="stat-sub" id="statApproaches">0 approaches total</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Claude Processes</div>
      <div class="stat-value blue" id="statClaude">0</div>
      <div class="stat-sub">Active instances</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Memory Usage</div>
      <div class="stat-value green" id="statMemory">0%</div>
      <div class="stat-sub" id="statMemoryDetail">0 / 0 GB</div>
      <div class="progress-bar">
        <div class="progress-fill" id="memoryBar" style="width: 0%"></div>
      </div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Time Remaining</div>
      <div class="stat-value yellow" id="statTime">--:--</div>
      <div class="stat-sub" id="statUptime">Uptime: 0m</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Commits</div>
      <div class="stat-value green" id="statCommits">0</div>
      <div class="stat-sub">Total commits</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Errors</div>
      <div class="stat-value red" id="statErrors">0</div>
      <div class="stat-sub">Total errors</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Zulip</div>
      <div class="stat-value" id="statZulip">--</div>
      <div class="stat-sub" id="statZulipDetail">Checking...</div>
    </div>
  </div>

  <div class="section" id="zulipSection">
    <div class="section-header">
      <span class="section-title">Zulip Coordination</span>
      <span class="badge" id="zulipBadge">checking...</span>
    </div>
    <div class="prompt-editor-container" style="padding: 16px;">
      <div id="zulipInfo">
        <p style="color: var(--text-secondary); margin-bottom: 12px;">
          All agents coordinate via Zulip. View real-time messages, file locks, and task updates.
        </p>
        <div style="display: flex; gap: 12px; flex-wrap: wrap;">
          <a id="zulipLink" href="#" target="_blank" class="btn btn-primary" style="text-decoration: none;">
            Open Zulip Dashboard
          </a>
          <a id="zulipStreamLink" href="#" target="_blank" class="btn btn-secondary" style="text-decoration: none;">
            View Coordination Stream
          </a>
        </div>
        <div style="margin-top: 16px; font-size: 12px; color: var(--text-secondary);">
          <strong>Coordination Topics:</strong>
          <ul style="margin: 8px 0; padding-left: 20px;">
            <li><code>orchestrator/{project}/session</code> - Session start/stop</li>
            <li><code>orchestrator/{project}/iterations</code> - Iteration progress</li>
            <li><code>orchestrator/{project}/approaches/*</code> - Per-approach threads</li>
            <li><code>orchestrator/{project}/logs</code> - Agent logs</li>
            <li><code>orchestrator/{project}/file-locks</code> - File reservations</li>
            <li><code>orchestrator/{project}/user-guidance</code> - Post here to modify PROMPT.md</li>
          </ul>
        </div>
      </div>
      <div id="zulipDisabled" style="display: none;">
        <p style="color: var(--text-secondary);">
          Zulip coordination is disabled. Start orchestrator without <code>--no-zulip</code> to enable.
        </p>
      </div>
    </div>
  </div>

  <div class="section">
    <div class="section-header">
      <span class="section-title">PROMPT.md Editor</span>
      <span class="badge" id="promptStatus">loaded</span>
    </div>
    <div class="prompt-editor-container">
      <textarea id="promptEditor" class="prompt-editor" placeholder="Loading PROMPT.md..."></textarea>
      <div class="prompt-actions">
        <button id="reloadPrompt" class="btn btn-secondary">Reload</button>
        <button id="savePrompt" class="btn btn-primary">Save Changes</button>
        <span id="promptMessage" class="prompt-message"></span>
      </div>
    </div>
  </div>

  <div class="section">
    <div class="section-header">
      <span class="section-title">Active Commands</span>
      <span class="badge running" id="activeCount">0 running</span>
    </div>
    <div class="command-list" id="activeCommands">
      <div class="empty-state">No active commands</div>
    </div>
  </div>

  <div class="section">
    <div class="section-header">
      <span class="section-title">Recent Commands</span>
      <span class="badge" id="historyCount">0 completed</span>
    </div>
    <div class="command-list" id="commandHistory">
      <div class="empty-state">No command history</div>
    </div>
  </div>

  <div class="section">
    <div class="section-header">
      <span class="section-title">Current Approaches</span>
    </div>
    <div class="approaches-grid" id="approachesGrid">
      <div class="empty-state">No approaches yet</div>
    </div>
  </div>

  <div class="section">
    <div class="section-header">
      <span class="section-title">Live Logs</span>
      <span class="badge" id="logCount">0 entries</span>
    </div>
    <div class="log-container" id="logContainer">
      <div class="empty-state">Waiting for logs...</div>
    </div>
  </div>

  <script>
    let connected = false;
    let eventSource = null;
    let state = { activeCommands: {}, commandHistory: [], logs: [], stats: {}, approaches: [] };

    function formatBytes(bytes) {
      return (bytes / 1024 / 1024 / 1024).toFixed(1) + ' GB';
    }

    function formatDuration(ms) {
      if (ms < 1000) return ms + 'ms';
      if (ms < 60000) return (ms / 1000).toFixed(1) + 's';
      const mins = Math.floor(ms / 60000);
      const secs = Math.floor((ms % 60000) / 1000);
      return mins + 'm ' + secs + 's';
    }

    function formatTimeRemaining(ms) {
      if (ms <= 0) return '00:00';
      const hours = Math.floor(ms / 3600000);
      const mins = Math.floor((ms % 3600000) / 60000);
      return hours.toString().padStart(2, '0') + ':' + mins.toString().padStart(2, '0');
    }

    function updateUI() {
      // Connection status
      const dot = document.getElementById('connectionDot');
      const text = document.getElementById('connectionText');
      dot.className = 'connection-dot' + (connected ? ' connected' : '');
      text.textContent = connected ? 'Connected' : 'Disconnected';

      // Stats
      if (state.stats) {
        document.getElementById('statIteration').textContent = state.state?.iteration || 0;
        document.getElementById('statApproaches').textContent = (state.state?.totalApproachesGenerated || 0) + ' approaches total';
        document.getElementById('statClaude').textContent = state.stats.claudeProcesses || 0;
        document.getElementById('statCommits').textContent = state.state?.totalCommits || 0;
        document.getElementById('statErrors').textContent = state.state?.errors?.length || 0;

        // Zulip status
        if (state.stats.zulip) {
          const zulip = state.stats.zulip;
          const zulipEl = document.getElementById('statZulip');
          const zulipDetailEl = document.getElementById('statZulipDetail');
          const zulipBadge = document.getElementById('zulipBadge');
          const zulipInfo = document.getElementById('zulipInfo');
          const zulipDisabled = document.getElementById('zulipDisabled');
          const zulipLink = document.getElementById('zulipLink');
          const zulipStreamLink = document.getElementById('zulipStreamLink');

          if (!zulip.enabled) {
            zulipEl.textContent = 'OFF';
            zulipEl.className = 'stat-value';
            zulipDetailEl.textContent = 'Disabled (--no-zulip)';
            zulipBadge.textContent = 'disabled';
            zulipInfo.style.display = 'none';
            zulipDisabled.style.display = 'block';
          } else if (zulip.connected) {
            zulipEl.textContent = '✓';
            zulipEl.className = 'stat-value green';
            zulipDetailEl.textContent = 'Session: ' + (zulip.sessionId || '--');
            zulipBadge.textContent = 'connected';
            zulipBadge.className = 'badge success';
            zulipInfo.style.display = 'block';
            zulipDisabled.style.display = 'none';
            // Update links
            if (zulip.site) {
              zulipLink.href = zulip.site;
              const streamUrl = zulip.site + '/#narrow/stream/' + encodeURIComponent(zulip.stream);
              zulipStreamLink.href = streamUrl;
            }
          } else {
            zulipEl.textContent = '✗';
            zulipEl.className = 'stat-value red';
            zulipDetailEl.textContent = 'Not connected';
            zulipBadge.textContent = 'disconnected';
            zulipBadge.className = 'badge error';
          }
        }

        if (state.stats.memory) {
          const pct = parseFloat(state.stats.memory.percentUsed);
          document.getElementById('statMemory').textContent = pct + '%';
          document.getElementById('statMemoryDetail').textContent =
            formatBytes(state.stats.memory.used) + ' / ' + formatBytes(state.stats.memory.total);
          document.getElementById('memoryBar').style.width = pct + '%';
        }

        document.getElementById('statTime').textContent = formatTimeRemaining(state.stats.remainingTime || 0);
        document.getElementById('statUptime').textContent = 'Uptime: ' + formatDuration(state.stats.uptime || 0);
      }

      // Active commands
      const activeContainer = document.getElementById('activeCommands');
      const activeKeys = Object.keys(state.activeCommands);
      document.getElementById('activeCount').textContent = activeKeys.length + ' running';

      if (activeKeys.length === 0) {
        activeContainer.innerHTML = '<div class="empty-state">No active commands</div>';
      } else {
        activeContainer.innerHTML = activeKeys.map(id => {
          const cmd = state.activeCommands[id];
          return \`
            <div class="command-item running">
              <div class="command-header">
                <span class="command-name">\${escapeHtml(cmd.type || 'Command')}: \${escapeHtml(cmd.name || id)}</span>
                <span class="badge running pulse">Running</span>
              </div>
              <div class="command-meta">
                <span>Dir: \${escapeHtml(cmd.cwd || '.')}</span>
                <span>Time: \${formatDuration(Date.now() - cmd.startTime)}</span>
              </div>
              \${cmd.output ? \`<div class="command-output">\${escapeHtml(cmd.output.slice(-2000))}</div>\` : ''}
            </div>
          \`;
        }).join('');
      }

      // Command history
      const historyContainer = document.getElementById('commandHistory');
      document.getElementById('historyCount').textContent = state.commandHistory.length + ' completed';

      if (state.commandHistory.length === 0) {
        historyContainer.innerHTML = '<div class="empty-state">No command history</div>';
      } else {
        historyContainer.innerHTML = state.commandHistory.slice(0, 20).map(cmd => {
          const statusClass = cmd.status === 'success' ? 'success' : 'error';
          return \`
            <div class="command-item \${statusClass}">
              <div class="command-header">
                <span class="command-name">\${escapeHtml(cmd.type || 'Command')}: \${escapeHtml(cmd.name || cmd.id)}</span>
                <span class="badge \${statusClass}">\${cmd.status}</span>
              </div>
              <div class="command-meta">
                <span>Dir: \${escapeHtml(cmd.cwd || '.')}</span>
                <span>Time: \${formatDuration(cmd.duration || 0)}</span>
              </div>
              \${cmd.error ? \`<div class="command-output" style="color: var(--accent-red)">\${escapeHtml(cmd.error)}</div>\` : ''}
            </div>
          \`;
        }).join('');
      }

      // Approaches
      const approachesGrid = document.getElementById('approachesGrid');
      if (state.approaches && state.approaches.length > 0) {
        approachesGrid.innerHTML = state.approaches.map(a => {
          const statusClass = a.status === 'completed' ? 'completed' : a.status === 'failed' ? 'failed' : 'in-progress';
          return \`
            <div class="approach-card \${statusClass}">
              <div class="approach-title">\${escapeHtml(a.title)}</div>
              <div class="approach-status">Iteration \${a.iteration || '?'} - \${a.status || 'pending'}</div>
            </div>
          \`;
        }).join('');
      } else {
        approachesGrid.innerHTML = '<div class="empty-state">No approaches yet</div>';
      }

      // Logs
      const logContainer = document.getElementById('logContainer');
      document.getElementById('logCount').textContent = state.logs.length + ' entries';

      if (state.logs.length === 0) {
        logContainer.innerHTML = '<div class="empty-state">Waiting for logs...</div>';
      } else {
        logContainer.innerHTML = state.logs.slice(0, 100).map(log => \`
          <div class="log-entry">
            <span class="log-time">\${log.elapsed}m</span>
            <span class="log-level \${log.level}">\${log.level}</span>
            <span class="log-message">\${escapeHtml(log.message)}\${log.data && Object.keys(log.data).length ? ' ' + escapeHtml(JSON.stringify(log.data)) : ''}</span>
          </div>
        \`).join('');
      }
    }

    function escapeHtml(str) {
      if (typeof str !== 'string') return '';
      return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function connect() {
      eventSource = new EventSource('/events');

      eventSource.onopen = () => {
        connected = true;
        updateUI();
      };

      eventSource.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data);
          handleEvent(data);
        } catch (err) {
          console.error('Failed to parse event:', err);
        }
      };

      eventSource.onerror = () => {
        connected = false;
        updateUI();
        eventSource.close();
        setTimeout(connect, 3000);
      };
    }

    function handleEvent(data) {
      switch (data.type) {
        case 'init':
          state.activeCommands = {};
          data.activeCommands.forEach(cmd => {
            state.activeCommands[cmd.id] = cmd;
          });
          state.commandHistory = data.commandHistory || [];
          state.logs = data.logs || [];
          state.stats = data.stats || {};
          state.state = data.state || {};
          state.approaches = data.state?.approaches || [];
          break;
        case 'command_start':
          state.activeCommands[data.command.id] = data.command;
          break;
        case 'command_update':
          if (state.activeCommands[data.id]) {
            Object.assign(state.activeCommands[data.id], data.updates);
            if (data.updates.output) {
              state.activeCommands[data.id].output = (state.activeCommands[data.id].output || '') + data.updates.output;
            }
          }
          break;
        case 'command_finish':
          delete state.activeCommands[data.command.id];
          state.commandHistory.unshift(data.command);
          if (state.commandHistory.length > 100) state.commandHistory.pop();
          break;
        case 'log':
          state.logs.unshift(data.entry);
          if (state.logs.length > 500) state.logs.pop();
          break;
        case 'stats':
          state.stats = data.stats;
          state.state = data.state;
          state.approaches = data.state?.approaches || [];
          break;
      }
      updateUI();
    }

    // Initial fetch
    fetch('/api/status')
      .then(r => r.json())
      .then(data => {
        state.activeCommands = {};
        data.activeCommands.forEach(cmd => {
          state.activeCommands[cmd.id] = cmd;
        });
        state.commandHistory = data.commandHistory || [];
        state.logs = data.logs || [];
        state.stats = data.stats || {};
        state.state = data.state || {};
        state.approaches = data.state?.approaches || [];
        updateUI();
      })
      .catch(console.error);

    connect();

    // Periodic stats refresh
    setInterval(() => {
      fetch('/api/status')
        .then(r => r.json())
        .then(data => {
          state.stats = data.stats;
          state.state = data.state;
          state.approaches = data.state?.approaches || [];
          updateUI();
        })
        .catch(() => {});
    }, 5000);

    // PROMPT.md Editor functionality
    const promptEditor = document.getElementById('promptEditor');
    const reloadBtn = document.getElementById('reloadPrompt');
    const saveBtn = document.getElementById('savePrompt');
    const promptMessage = document.getElementById('promptMessage');
    const promptStatus = document.getElementById('promptStatus');
    let originalPrompt = '';

    function loadPrompt() {
      promptStatus.textContent = 'loading...';
      fetch('/api/prompt')
        .then(r => r.json())
        .then(data => {
          if (data.error) {
            promptEditor.value = '# Error loading PROMPT.md\\n\\n' + data.error;
            promptStatus.textContent = 'error';
          } else {
            promptEditor.value = data.content;
            originalPrompt = data.content;
            promptStatus.textContent = 'loaded';
          }
        })
        .catch(err => {
          promptEditor.value = '# Error\\n\\nFailed to load PROMPT.md: ' + err.message;
          promptStatus.textContent = 'error';
        });
    }

    function savePrompt() {
      const content = promptEditor.value;
      saveBtn.disabled = true;
      promptMessage.textContent = 'Saving...';
      promptMessage.className = 'prompt-message';

      fetch('/api/prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content })
      })
        .then(r => r.json())
        .then(data => {
          if (data.error) {
            promptMessage.textContent = 'Error: ' + data.error;
            promptMessage.className = 'prompt-message error';
          } else {
            promptMessage.textContent = 'Saved! Changes will apply at next planning stage.';
            promptMessage.className = 'prompt-message success';
            originalPrompt = content;
            promptStatus.textContent = 'saved';
            setTimeout(() => {
              promptMessage.textContent = '';
            }, 5000);
          }
        })
        .catch(err => {
          promptMessage.textContent = 'Error: ' + err.message;
          promptMessage.className = 'prompt-message error';
        })
        .finally(() => {
          saveBtn.disabled = false;
        });
    }

    reloadBtn.addEventListener('click', () => {
      if (promptEditor.value !== originalPrompt) {
        if (!confirm('Discard unsaved changes and reload?')) return;
      }
      loadPrompt();
      promptMessage.textContent = 'Reloaded from disk';
      promptMessage.className = 'prompt-message success';
      setTimeout(() => { promptMessage.textContent = ''; }, 3000);
    });

    saveBtn.addEventListener('click', savePrompt);

    // Keyboard shortcut: Ctrl/Cmd+S to save
    promptEditor.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        savePrompt();
      }
    });

    // Track unsaved changes
    promptEditor.addEventListener('input', () => {
      if (promptEditor.value !== originalPrompt) {
        promptStatus.textContent = 'modified';
      } else {
        promptStatus.textContent = 'loaded';
      }
    });

    // Load prompt on page load
    loadPrompt();
  </script>
</body>
</html>`;
}

function startWebServer() {
  return new Promise((resolve) => {
    webServer = createServer(async (req, res) => {
      const url = new URL(req.url, `http://${req.headers.host}`);

      // CORS headers
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      // Routes
      if (url.pathname === '/' || url.pathname === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(getDashboardHTML());
      } else if (url.pathname === '/api/status') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          stats: getSystemStats(),
          state: state,
          activeCommands: Array.from(commandTracker.activeCommands.values()),
          commandHistory: commandTracker.commandHistory,
          logs: commandTracker.logs,
        }));
      } else if (url.pathname === '/api/prompt' && req.method === 'GET') {
        // Read PROMPT.md
        try {
          const promptPath = resolve(CONFIG.projectKey, CONFIG.promptFile);
          const content = await readFile(promptPath, 'utf-8');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ content, path: promptPath }));
        } catch (error) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: error.message, content: '' }));
        }
      } else if (url.pathname === '/api/prompt' && req.method === 'POST') {
        // Write PROMPT.md
        let body = '';
        req.on('data', chunk => { body += chunk.toString(); });
        req.on('end', async () => {
          try {
            const { content } = JSON.parse(body);
            const promptPath = resolve(CONFIG.projectKey, CONFIG.promptFile);
            await writeFile(promptPath, content, 'utf-8');
            await log('INFO', 'PROMPT.md updated via dashboard', { length: content.length });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, path: promptPath }));
          } catch (error) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: error.message }));
          }
        });
        return; // Don't end response here, handled in req.on('end')
      } else if (url.pathname === '/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
        });

        // Send initial state
        const initData = {
          type: 'init',
          stats: getSystemStats(),
          state: state,
          activeCommands: Array.from(commandTracker.activeCommands.values()),
          commandHistory: commandTracker.commandHistory,
          logs: commandTracker.logs,
        };
        res.write(`data: ${JSON.stringify(initData)}\n\n`);

        // Add to SSE clients
        commandTracker.sseClients.add(res);

        // Periodic stats update
        const statsInterval = setInterval(() => {
          try {
            const statsData = {
              type: 'stats',
              stats: getSystemStats(),
              state: state,
            };
            res.write(`data: ${JSON.stringify(statsData)}\n\n`);
          } catch {
            clearInterval(statsInterval);
          }
        }, 5000);

        req.on('close', () => {
          commandTracker.sseClients.delete(res);
          clearInterval(statsInterval);
        });
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
      }
    });

    webServer.listen(CONFIG.webServerPort, () => {
      console.log(`\n  Dashboard available at: http://localhost:${CONFIG.webServerPort}\n`);
      resolve();
    });

    webServer.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.log(`  Port ${CONFIG.webServerPort} in use, trying ${CONFIG.webServerPort + 1}`);
        CONFIG.webServerPort++;
        webServer.listen(CONFIG.webServerPort);
      }
    });
  });
}

function stopWebServer() {
  if (webServer) {
    webServer.close();
    webServer = null;
  }
}

// ============================================================================
// Beads Task Management
// ============================================================================

async function createBeadsTasks(approaches) {
  // Check if beads (br) is available
  try {
    execSync('which br', { encoding: 'utf-8', stdio: 'pipe' });
  } catch {
    await log('INFO', 'Beads (br) not available, skipping task creation');
    return approaches.map(() => null);
  }

  await log('INFO', `Creating ${approaches.length} beads tasks`);

  const taskIds = [];

  for (const approach of approaches) {
    if (CONFIG.dryRun) {
      console.log(`[DRY RUN] br create --title="${approach.title}" --type=task --priority=2`);
      taskIds.push(`dry-run-${randomUUID().substring(0, 8)}`);
      continue;
    }

    try {
      const result = await runCommand(
        `br create --title="${approach.title.replace(/"/g, '\\"')}" --description="${approach.description.replace(/"/g, '\\"')}" --type=task --priority=2`
      );

      // Extract task ID from output
      const match = result.match(/br-(\d+)/);
      if (match) {
        taskIds.push(match[0]);
      } else {
        taskIds.push(null);
      }
    } catch (error) {
      await log('ERROR', 'Failed to create beads task', { approach: approach.title, error: error.message });
      taskIds.push(null);
    }
  }

  // Sync beads
  try {
    runCommand('br sync --flush-only');
  } catch {
    // Non-fatal
  }

  return taskIds;
}

async function closeBeadsTask(taskId, reason = 'Completed') {
  if (!taskId) return;

  if (CONFIG.dryRun) {
    console.log(`[DRY RUN] br close ${taskId}`);
    return;
  }

  try {
    runCommand(`br close ${taskId} --reason="${reason}"`);
    runCommand('br sync --flush-only');
  } catch (error) {
    await log('WARN', 'Failed to close beads task', { taskId, error: error.message });
  }
}

// ============================================================================
// Core Workflow Steps
// ============================================================================

async function readGoalPrompt() {
  try {
    const promptPath = resolve(CONFIG.projectKey, CONFIG.promptFile);
    // Always read fresh from disk - allows live edits via dashboard
    const content = await readFile(promptPath, 'utf-8');
    await log('INFO', 'Loaded goal prompt (fresh read from disk)', {
      path: promptPath,
      length: content.length,
      preview: content.substring(0, 100).replace(/\n/g, ' ')
    });
    return content;
  } catch (error) {
    await log('ERROR', `Failed to read prompt file: ${CONFIG.promptFile}`, { error: error.message });
    throw new Error(`PROMPT.md not found at ${CONFIG.promptFile}. Please create it with your goal.`);
  }
}

async function planApproaches(goal, previousApproaches = []) {
  await log('INFO', 'Planning new approaches', { numApproaches: CONFIG.numApproaches });

  const previousContext = previousApproaches.length > 0
    ? `\n\nPrevious approaches already tried (DO NOT repeat these, find NEW angles):\n${previousApproaches.map((a, i) => `${i + 1}. ${a.title}: ${a.summary || 'no summary'}`).join('\n')}`
    : '';

  const prompt = `You are a strategic planner. Your task is to create exactly ${CONFIG.numApproaches} distinct approaches to achieve the following goal.

GOAL FROM PROMPT.md:
${goal}

REQUIREMENTS:
1. Each approach must be NARROW and FOCUSED - better to succeed at something specific than fail at something broad
2. Each approach should tackle a DIFFERENT aspect or use a DIFFERENT methodology
3. Approaches should be IMPLEMENTABLE in a single coding session
4. Consider edge cases, error handling, testing, documentation, and user experience
5. Be ORIGINAL - don't repeat conventional wisdom, find unique angles
${previousContext}

Output your response as a JSON array with exactly ${CONFIG.numApproaches} objects, each with:
- "id": unique identifier (approach-1, approach-2, etc.)
- "title": short descriptive title (max 50 chars)
- "description": detailed description of what to implement (100-200 words)
- "key_files": array of likely files to create/modify
- "success_criteria": how to know when this approach is complete

Respond ONLY with the JSON array, no other text.`;

  const response = await runClaude(prompt, { skipPermissions: true });

  try {
    // Extract JSON from response
    const jsonMatch = response.match(/\[[\s\S]*\]/);
    if (!jsonMatch) {
      throw new Error('No JSON array found in response');
    }

    const approaches = JSON.parse(jsonMatch[0]);
    await log('INFO', 'Planned approaches', { count: approaches.length, titles: approaches.map(a => a.title) });
    return approaches;
  } catch (error) {
    await log('ERROR', 'Failed to parse approaches', { error: error.message, response: response.substring(0, 500) });

    // Return a fallback minimal approach
    return [{
      id: 'approach-fallback',
      title: 'Fallback: Core Implementation',
      description: 'Implement the core functionality directly based on the goal.',
      key_files: ['src/index.ts'],
      success_criteria: 'Core functionality works as specified in the goal.',
    }];
  }
}

async function setupApproachDirectory(approach, index) {
  const dirName = `approach-${index + 1}-${approach.id || approach.title.toLowerCase().replace(/\s+/g, '-').substring(0, 20)}`;
  const approachDir = resolve(CONFIG.projectKey, CONFIG.workDir, dirName);

  await log('INFO', `Setting up directory for approach ${index + 1}`, { dir: approachDir });

  await mkdir(approachDir, { recursive: true });

  // Create approach-specific README
  const readme = `# ${approach.title}

## Description
${approach.description}

## Success Criteria
${approach.success_criteria}

## Key Files
${(approach.key_files || []).map(f => `- ${f}`).join('\n')}

## Status
- Created: ${new Date().toISOString()}
- Status: In Progress

## Notes
_Add implementation notes here_
`;

  await writeFile(join(approachDir, 'README.md'), readme);

  // Create basic structure
  await mkdir(join(approachDir, 'src'), { recursive: true });

  return approachDir;
}

async function implementApproach(approach, approachDir, goal) {
  await log('INFO', `Implementing approach: ${approach.title}`, { dir: approachDir });

  const prompt = `You are implementing a focused approach to achieve a larger goal.

OVERALL GOAL:
${goal}

YOUR SPECIFIC APPROACH:
Title: ${approach.title}
Description: ${approach.description}
Success Criteria: ${approach.success_criteria}
Key Files: ${(approach.key_files || []).join(', ')}

INSTRUCTIONS:
1. Read the README.md in this directory for context
2. Implement this approach completely - create all necessary files
3. Focus on QUALITY over QUANTITY - make it work perfectly for the narrow scope
4. Include proper error handling and edge cases
5. Add comments explaining the key decisions
6. Create a simple test or demonstration if appropriate
7. Update the README.md with implementation notes

Work in the current directory. Be thorough but focused.`;

  const result = await runClaude(prompt, {
    cwd: approachDir,
    skipPermissions: true,
    timeout: 45 * 60 * 1000, // 45 minutes for implementation
  });

  return result;
}

async function announceGitOperation(operation, details) {
  const projectName = CONFIG.projectKey.split('/').pop();
  const emoji = operation === 'push' ? '🚀' : operation === 'commit' ? '📝' : '🔄';

  await sendZulipMessage('git',
    `${emoji} **Git ${operation.charAt(0).toUpperCase() + operation.slice(1)}**\n` +
    `- Branch: \`${details.branch || 'main'}\`\n` +
    `- Files: ${details.files || 'N/A'}\n` +
    (details.message ? `- Message: ${details.message}\n` : '') +
    (details.sha ? `- SHA: \`${details.sha.substring(0, 7)}\`\n` : '') +
    (details.error ? `- Error: ${details.error}\n` : ''),
    { type: `git_${operation}`, ...details }
  );
}

async function gitPushToRemote(cwd = process.cwd()) {
  await log('INFO', 'Pushing changes to remote', { cwd });

  if (CONFIG.dryRun) {
    console.log(`[DRY RUN] git push in ${cwd}`);
    return { success: true, dryRun: true };
  }

  try {
    // Get current branch
    const branch = execSync('git rev-parse --abbrev-ref HEAD', {
      cwd,
      encoding: 'utf-8',
      timeout: 10000,
    }).trim();

    // Get last commit info
    const lastCommit = execSync('git log -1 --format="%H %s"', {
      cwd,
      encoding: 'utf-8',
      timeout: 10000,
    }).trim();
    const [sha, ...messageParts] = lastCommit.split(' ');
    const message = messageParts.join(' ');

    // Check if remote exists
    try {
      execSync('git remote get-url origin', { cwd, encoding: 'utf-8', timeout: 5000, stdio: 'pipe' });
    } catch {
      await log('WARN', 'No remote origin configured, skipping push', { cwd });
      return { success: false, reason: 'no_remote' };
    }

    // Push to remote
    const result = execSync(`git push -u origin ${branch}`, {
      cwd,
      encoding: 'utf-8',
      timeout: 60000,
      stdio: 'pipe',
    });

    await log('INFO', 'Successfully pushed to remote', { branch, sha: sha.substring(0, 7) });

    // Announce to Zulip git topic
    await announceGitOperation('push', {
      branch,
      sha,
      message,
      cwd: basename(cwd),
    });

    state.totalPushes = (state.totalPushes || 0) + 1;
    return { success: true, branch, sha, message };
  } catch (error) {
    await log('ERROR', 'Failed to push to remote', { error: error.message, cwd });
    await announceGitOperation('push', {
      error: error.message,
      cwd: basename(cwd),
    });
    return { success: false, error: error.message };
  }
}

async function commitApproachWork(approach, approachDir) {
  await log('INFO', `Committing work for: ${approach.title}`, { dir: approachDir });

  const prompt = `You need to finalize and commit the implementation work in this directory.

TASKS:
1. Check what files exist and what needs to be committed
2. Create or update .gitignore to exclude:
   - node_modules/
   - .env and secrets
   - build artifacts
   - IDE files
   - OS files (.DS_Store, etc.)
3. Stage all appropriate files with git add
4. Create a meaningful commit with the message format:
   "feat(approach): ${approach.title}"

   Include a body describing what was implemented.
5. Verify the commit was successful

Be thorough and make sure nothing important is missed.`;

  const result = await runClaude(prompt, {
    cwd: approachDir,
    skipPermissions: true,
    timeout: 10 * 60 * 1000, // 10 minutes for commit
  });

  state.totalCommits++;

  // Announce commit to Zulip
  try {
    const commitInfo = execSync('git log -1 --format="%H|%s"', {
      cwd: approachDir,
      encoding: 'utf-8',
      timeout: 5000,
    }).trim();
    const [sha, message] = commitInfo.split('|');
    const filesChanged = execSync('git diff --stat HEAD~1 HEAD 2>/dev/null | tail -1 || echo "unknown"', {
      cwd: approachDir,
      encoding: 'utf-8',
      timeout: 5000,
    }).trim();

    await announceGitOperation('commit', {
      sha,
      message,
      files: filesChanged,
      approach: approach.title,
    });
  } catch {
    // Non-fatal if we can't get commit details
  }

  // Push to remote after commit
  await gitPushToRemote(approachDir);

  return result;
}

async function generateIterationSummary(approaches, approachDirs, goal) {
  await log('INFO', 'Generating iteration summary');

  const approachList = approaches.map((a, i) => `${i + 1}. ${a.title} (${approachDirs[i]})`).join('\n');

  const prompt = `You are summarizing an iteration of multi-approach development.

GOAL:
${goal}

APPROACHES IMPLEMENTED THIS ITERATION:
${approachList}

TASKS:
1. Read each approach's README.md and implementation files
2. Evaluate which approaches were most successful
3. Identify patterns, insights, and lessons learned
4. Create a summary report in the project root: ITERATION_${state.iteration}_SUMMARY.md
5. Include:
   - Overview of what was attempted
   - Success/failure assessment for each approach
   - Key insights and patterns discovered
   - Recommendations for next iteration
   - Any bugs or issues found
6. Commit this summary file

Be analytical and honest about what worked and what didn't.`;

  const result = await runClaude(prompt, {
    cwd: CONFIG.projectKey,
    skipPermissions: true,
    timeout: 15 * 60 * 1000,
  });

  // Push after committing summary
  await gitPushToRemote(CONFIG.projectKey);

  return result;
}

async function createRunnerScript(approaches, approachDirs) {
  await log('INFO', 'Creating runner script');

  const approachInfo = approaches.map((a, i) => ({
    name: a.title,
    dir: approachDirs[i],
    description: a.description,
  }));

  const prompt = `Create a comprehensive runner script that executes and tests all the approaches.

APPROACHES:
${JSON.stringify(approachInfo, null, 2)}

CREATE A FILE: run-approaches.mjs

REQUIREMENTS:
1. The script should be a Node.js ESM module
2. It should:
   - Run each approach's main entry point (look for index.js, main.js, or package.json scripts)
   - Capture output and errors
   - Measure execution time
   - Generate a report with:
     - Success/failure status for each approach
     - Performance metrics
     - Error messages if any
     - Improvement suggestions
   - Save report to APPROACH_REPORT.md
3. Include error handling so one failure doesn't stop others
4. Add a --parallel flag option to run approaches concurrently
5. Make it executable with proper shebang

Also create any helper files needed. Commit all changes.`;

  const result = await runClaude(prompt, {
    cwd: CONFIG.projectKey,
    skipPermissions: true,
    timeout: 20 * 60 * 1000,
  });

  // Push after committing runner script
  await gitPushToRemote(CONFIG.projectKey);

  return result;
}

// ============================================================================
// Main Orchestration Loop
// ============================================================================

async function runIteration() {
  state.iteration++;
  await log('INFO', `Starting iteration ${state.iteration}`, {
    remainingTime: `${(getRemainingTime() / 1000 / 60).toFixed(0)} minutes`
  });

  // Check for user guidance before planning
  await checkUserGuidance();

  // IMPORTANT: Re-read PROMPT.md fresh before each planning stage
  // This allows users to modify the goal via the dashboard between iterations
  await log('INFO', 'Re-reading PROMPT.md before planning stage');
  const goal = await readGoalPrompt();

  // Announce iteration start on Zulip
  await announceIterationStart(state.iteration, goal);

  // Plan approaches
  const approaches = await planApproaches(goal, state.approaches);
  state.totalApproachesGenerated += approaches.length;

  // Create beads tasks
  const taskIds = await createBeadsTasks(approaches);

  // Setup directories and implement each approach
  const approachDirs = [];

  for (let i = 0; i < approaches.length && shouldContinue(); i++) {
    const approach = approaches[i];
    const taskId = taskIds[i];

    try {
      // Setup directory
      const approachDir = await setupApproachDirectory(approach, i);
      approachDirs.push(approachDir);

      // Announce approach start on Zulip
      await announceApproachStart(approach, i, approachDir);

      // Reserve files via Zulip coordination
      const reservedFiles = approach.key_files || [];
      if (reservedFiles.length > 0) {
        await reserveFilesViaZulip(reservedFiles, `agent-${i + 1}`, `Implementing: ${approach.title}`);
      }

      // Implement
      await implementApproach(approach, approachDir, goal);

      // Commit
      await commitApproachWork(approach, approachDir);

      // Release file reservations
      if (reservedFiles.length > 0) {
        await releaseFilesViaZulip(reservedFiles, `agent-${i + 1}`);
      }

      // Close beads task
      if (taskId) {
        await closeBeadsTask(taskId, 'Implementation complete');
      }

      // Track success
      approach.status = 'completed';
      approach.dir = approachDir;

      // Announce approach completion on Zulip
      await announceApproachEnd(approach, i, 'completed');

    } catch (error) {
      await log('ERROR', `Failed to complete approach ${i + 1}`, {
        title: approach.title,
        error: error.message
      });
      approach.status = 'failed';
      approach.error = error.message;

      // Announce approach failure on Zulip
      await announceApproachEnd(approach, i, 'failed', error.message);
    }

    await saveState();
  }

  // Add to history
  state.approaches.push(...approaches.map(a => ({
    title: a.title,
    summary: a.description.substring(0, 100),
    status: a.status,
    iteration: state.iteration,
  })));

  // Generate summary
  if (shouldContinue() && approachDirs.length > 0) {
    try {
      await generateIterationSummary(approaches, approachDirs, goal);
    } catch (error) {
      await log('WARN', 'Failed to generate summary', { error: error.message });
    }
  }

  // Create runner script
  if (shouldContinue() && approachDirs.length > 0) {
    try {
      await createRunnerScript(approaches, approachDirs);
    } catch (error) {
      await log('WARN', 'Failed to create runner script', { error: error.message });
    }
  }

  await saveState();

  const iterationStats = {
    total: approaches.length,
    successful: approaches.filter(a => a.status === 'completed').length,
    failed: approaches.filter(a => a.status === 'failed').length,
  };

  await log('INFO', `Completed iteration ${state.iteration}`, iterationStats);

  // Announce iteration end on Zulip
  await announceIterationEnd(state.iteration, iterationStats);
}

async function main() {
  console.log(`
╔════════════════════════════════════════════════════════════════════╗
║              Multi-Agent Orchestrator v1.0                         ║
║                                                                    ║
║  Coordinating ${String(CONFIG.numApproaches).padEnd(2)} parallel approaches toward your goal          ║
║  Max runtime: ${String(CONFIG.maxHours).padEnd(4)} hours                                         ║
║  Work directory: ${CONFIG.workDir.padEnd(20).substring(0, 20)}                               ║
║  Dashboard: http://localhost:${String(CONFIG.webServerPort).padEnd(5)}                            ║
║  Zulip: ${CONFIG.zulip.enabled ? CONFIG.zulip.stream.padEnd(30).substring(0, 30) : 'disabled'.padEnd(30)}               ║
╚════════════════════════════════════════════════════════════════════╝
`);

  try {
    // Load existing state
    await loadState();

    // Start web server first so user can monitor immediately
    await startWebServer();

    // Create work directory
    await mkdir(resolve(CONFIG.projectKey, CONFIG.workDir), { recursive: true });

    // Verify PROMPT.md exists
    try {
      await access(resolve(CONFIG.projectKey, CONFIG.promptFile));
    } catch {
      console.error(`\nERROR: ${CONFIG.promptFile} not found!`);
      console.error('Please create PROMPT.md with your goal before running the orchestrator.\n');
      console.error('Example PROMPT.md content:');
      console.error('---');
      console.error('# Goal\n');
      console.error('Build a high-performance REST API for user management with:\n');
      console.error('- JWT authentication\n');
      console.error('- Rate limiting\n');
      console.error('- Input validation\n');
      console.error('---\n');
      process.exit(1);
    }

    // Start Zulip coordination
    await ensureZulipRunning();

    // Announce orchestrator start on Zulip
    if (zulipConnected) {
      await announceOrchestratorStart();
      await log('INFO', 'Zulip coordination active', {
        stream: CONFIG.zulip.stream,
        site: CONFIG.zulip.site
      });
    }

    // Start Agent Mail
    await startAgentMail();

    // Main loop
    while (shouldContinue()) {
      try {
        await runIteration();

        // Brief pause between iterations
        if (shouldContinue()) {
          await log('INFO', 'Pausing before next iteration', { seconds: 30 });
          await sleep(30000);
        }
      } catch (error) {
        await log('ERROR', 'Iteration failed', { error: error.message });

        // Wait before retrying
        await sleep(60000);
      }
    }

    await log('INFO', 'Orchestrator finished', {
      totalIterations: state.iteration,
      totalApproaches: state.totalApproachesGenerated,
      totalCommits: state.totalCommits,
      runtime: `${((Date.now() - startTime) / 1000 / 60 / 60).toFixed(2)} hours`,
    });

    // Announce orchestrator stop on Zulip
    await announceOrchestratorStop('completed');

  } catch (error) {
    await log('ERROR', 'Fatal error', { error: error.message, stack: error.stack });
    await announceOrchestratorStop(`fatal error: ${error.message}`);
    process.exit(1);
  } finally {
    stopWebServer();
    await stopAgentMail();
    await saveState();
  }
}

// Handle graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n\nReceived SIGINT, shutting down gracefully...');
  await log('INFO', 'Shutting down due to SIGINT');
  await announceOrchestratorStop('interrupted (SIGINT)');
  await saveState();
  stopWebServer();
  await stopAgentMail();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\n\nReceived SIGTERM, shutting down gracefully...');
  await log('INFO', 'Shutting down due to SIGTERM');
  await announceOrchestratorStop('terminated (SIGTERM)');
  await saveState();
  stopWebServer();
  await stopAgentMail();
  process.exit(0);
});

// Run
main();
