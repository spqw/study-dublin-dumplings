#!/usr/bin/env node
/**
 * Beads Task Monitor
 *
 * Monitors beads tasks and posts summaries to Zulip "beads" channel.
 * Runs as a background service alongside the orchestrator.
 *
 * Posts updates about:
 * - New tasks created
 * - Task status changes
 * - Task completions
 * - High-priority tasks
 *
 * Usage:
 *   node beads-monitor.mjs [options]
 *
 * Options:
 *   --repo-name <name>      Repository name (default: basename of cwd)
 *   --poll-interval <ms>    Poll interval in ms (default: 30000 = 30s)
 *   --no-zulip              Disable Zulip posting
 */

import { spawn, execSync } from 'child_process';
import { readFile, appendFile } from 'fs/promises';
import { basename, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ============================================================================
// Configuration
// ============================================================================

const repoName = process.argv.find((_, i, a) => a[i - 1] === '--repo-name') || basename(resolve(process.cwd()));

const CONFIG = {
  repoName: repoName,
  pollInterval: parseInt(process.argv.find((_, i, a) => a[i - 1] === '--poll-interval') || '30000'),
  zulip: {
    enabled: !process.argv.includes('--no-zulip'),
    site: process.env.ZULIP_SITE || 'https://146.59.228.144:8443',
    botEmail: process.env.ZULIP_BOT_EMAIL || 'claude-bot@zulip.local',
    apiKey: process.env.ZULIP_BOT_API_KEY || '4pzcV6APk3CAzgrHDyEQKbPPyo0hzjRW',
    stream: process.env.ZULIP_STREAM || repoName,
    beadsStream: 'beads',
  },
  logFile: './.orchestrator/beads-monitor.log',
};

let lastSeenTasks = new Map();
let lastReportTime = Date.now();
const reportIntervalMs = 5 * 60 * 1000; // Report every 5 minutes

// ============================================================================
// Logging
// ============================================================================

async function log(level, message, data = {}) {
  const timestamp = new Date().toISOString();
  const logLine = `[${timestamp}] [${level}] ${message}` +
    (Object.keys(data).length ? ` ${JSON.stringify(data)}` : '');

  console.log(logLine);
  try {
    await appendFile(CONFIG.logFile, logLine + '\n').catch(() => {});
  } catch {}
}

// ============================================================================
// Beads Task Monitoring
// ============================================================================

async function getBeadsTasks() {
  try {
    const result = execSync('br list --json 2>/dev/null || br list --status=open', {
      encoding: 'utf-8',
      cwd: process.cwd(),
      timeout: 10000,
    });

    // Try to parse as JSON first (newer br versions)
    try {
      return JSON.parse(result);
    } catch {
      // Fall back to parsing text output
      const tasks = [];
      const lines = result.split('\n');
      for (const line of lines) {
        if (line.includes('br-') || line.includes('[') || line.includes(']')) {
          tasks.push(line.trim());
        }
      }
      return tasks;
    }
  } catch (error) {
    await log('WARN', 'Failed to get beads tasks', { error: error.message });
    return [];
  }
}

async function getTaskDetails(taskId) {
  try {
    const result = execSync(`br show ${taskId} 2>/dev/null`, {
      encoding: 'utf-8',
      cwd: process.cwd(),
      timeout: 5000,
    });
    return result.trim();
  } catch {
    return null;
  }
}

async function generateTaskSummary(taskId, taskDetails) {
  try {
    const prompt = `Summarize this task in one brief sentence (max 60 chars):

Task ID: ${taskId}
Details: ${taskDetails || 'No details available'}

Return ONLY the summary sentence, nothing else.`;

    const result = execSync(`claude --model haiku --print --dangerously-skip-permissions "${prompt}"`, {
      encoding: 'utf-8',
      timeout: 10000,
      maxBuffer: 10 * 1024 * 1024,
    });

    return result.trim();
  } catch (error) {
    await log('WARN', `Failed to generate summary for ${taskId}`, { error: error.message });
    return null;
  }
}

async function getTaskSummary(taskId) {
  const details = await getTaskDetails(taskId);
  if (!details) return null;

  const summary = await generateTaskSummary(taskId, details);
  return { taskId, details, summary };
}

async function sendZulipMessage(topic, content) {
  if (!CONFIG.zulip.enabled) {
    return;
  }

  try {
    const message = `📋 **Beads Monitor** - ${CONFIG.repoName}\n\n${content}`;

    const curlCmd = `curl -sk -X POST "${CONFIG.zulip.site}/api/v1/messages" ` +
      `-u "${CONFIG.zulip.botEmail}:${CONFIG.zulip.apiKey}" ` +
      `-d "type=stream" ` +
      `-d "to=${CONFIG.zulip.beadsStream}" ` +
      `-d "topic=${encodeURIComponent(`${CONFIG.repoName}/${topic}`)}" ` +
      `-d "content=${encodeURIComponent(message)}"`;

    execSync(curlCmd, { encoding: 'utf-8', timeout: 5000, stdio: 'pipe' });
    await log('INFO', 'Posted to Zulip beads channel', { topic });
  } catch (error) {
    await log('WARN', 'Failed to send Zulip message', { error: error.message });
  }
}

async function ensureBeadsStream() {
  if (!CONFIG.zulip.enabled) return;

  try {
    const curlCmd = `curl -sk -X POST "${CONFIG.zulip.site}/api/v1/users/me/subscriptions" ` +
      `-u "${CONFIG.zulip.botEmail}:${CONFIG.zulip.apiKey}" ` +
      `-d "subscriptions=[{\\"name\\": \\"${CONFIG.zulip.beadsStream}\\", \\"description\\": \\"Beads task monitoring\\"}]"`;

    execSync(curlCmd, { encoding: 'utf-8', timeout: 10000, stdio: 'pipe' });
    await log('INFO', 'Ensured beads Zulip stream exists');
  } catch (error) {
    await log('WARN', 'Failed to ensure beads stream', { error: error.message });
  }
}

async function monitorBeads() {
  await log('INFO', 'Starting beads monitor', { repo: CONFIG.repoName, pollInterval: CONFIG.pollInterval });
  await ensureBeadsStream();

  let iteration = 0;
  while (true) {
    try {
      iteration++;
      const tasks = await getBeadsTasks();

      // Detect changes
      const currentTaskIds = new Set(
        tasks.map(t => typeof t === 'string' ? t.split(/\s+/)[0] : t.id)
      );

      // Find new tasks
      const newTasks = Array.from(currentTaskIds).filter(id => !lastSeenTasks.has(id));
      if (newTasks.length > 0) {
        await log('INFO', 'Detected new tasks', { count: newTasks.length, tasks: newTasks });

        // Generate summaries for new tasks using haiku model
        const summaries = [];
        for (const taskId of newTasks) {
          await log('INFO', `Generating summary for ${taskId}...`);
          const taskSummary = await getTaskSummary(taskId);
          if (taskSummary && taskSummary.summary) {
            summaries.push(`**${taskId}** - ${taskSummary.summary}`);
          } else {
            summaries.push(`**${taskId}** - (no details available)`);
          }
        }

        const message = `🆕 **New Tasks**\n${summaries.join('\n')}`;
        await sendZulipMessage('updates', message);
      }

      // Find removed/completed tasks
      const completedTasks = Array.from(lastSeenTasks.keys()).filter(id => !currentTaskIds.has(id));
      if (completedTasks.length > 0) {
        await log('INFO', 'Detected completed tasks', { count: completedTasks.length, tasks: completedTasks });

        // Generate summaries for completed tasks using haiku model
        const summaries = [];
        for (const taskId of completedTasks) {
          await log('INFO', `Generating summary for completed ${taskId}...`);
          const taskSummary = await getTaskSummary(taskId);
          if (taskSummary && taskSummary.summary) {
            summaries.push(`**${taskId}** - ${taskSummary.summary}`);
          } else {
            summaries.push(`**${taskId}** - (completed successfully)`);
          }
        }

        const message = `✅ **Completed Tasks**\n${summaries.join('\n')}`;
        await sendZulipMessage('updates', message);
      }

      // Update tracking
      lastSeenTasks.clear();
      currentTaskIds.forEach(id => lastSeenTasks.set(id, Date.now()));

      // Periodic full report
      if (Date.now() - lastReportTime > reportIntervalMs) {
        const summary = `📊 **Task Summary** (Iteration ${iteration})\n- Total tasks: ${currentTaskIds.size}\n- Monitor uptime: ${((Date.now() - startTime) / 1000 / 60).toFixed(1)}m`;
        await sendZulipMessage('summary', summary);
        lastReportTime = Date.now();
      }

      await new Promise(resolve => setTimeout(resolve, CONFIG.pollInterval));
    } catch (error) {
      await log('ERROR', 'Monitor loop error', { error: error.message });
      await new Promise(resolve => setTimeout(resolve, CONFIG.pollInterval));
    }
  }
}

const startTime = Date.now();

// Start monitoring
monitorBeads().catch(error => {
  console.error('Fatal error:', error);
  process.exit(1);
});
