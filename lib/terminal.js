// Opens files and windows of the desktop. Arguments always go as a list, never through a shell.
const childProcess = require('node:child_process');
const path = require('node:path');
const { root } = require('./config');
const { openCommand } = require('./monitor');

// True when the program started, and, with wait, also ended well.
function start(spawn, command, args, { wait, ...options } = {}) {
  return new Promise(resolve => {
    try {
      const child = spawn(command, args, { stdio: 'ignore', detached: !wait, ...options });
      child.once('error', () => resolve(false));
      if (wait) child.once('close', code => resolve(code === 0));
      else child.once('spawn', () => { child.unref?.(); resolve(true); });
    } catch { resolve(false); }
  });
}

function openFile(file, { platform = process.platform, spawn = childProcess.spawn } = {}) {
  return start(spawn, openCommand(platform), [file]);
}

// AppleScript quotes each argument itself.
const APPLESCRIPT = ['on run argv',
  'set line_ to "cd " & quoted form of item 1 of argv & " && " & quoted form of item 2 of argv & " " & quoted form of item 3 of argv & " monitor"',
  'tell application "Terminal"', 'activate', 'do script line_', 'end tell', 'end run'];

async function openMonitorWindow({ platform = process.platform, spawn = childProcess.spawn, env = process.env,
  node = process.execPath, cwd = root } = {}) {
  const bin = path.join(cwd, 'bin', 'utam-kit.js');
  if (platform === 'darwin')
    return start(spawn, 'osascript', [...APPLESCRIPT.flatMap(line => ['-e', line]), cwd, node, bin], { wait: true });
  // cmd reads metacharacters again, so no path goes on its command line.
  if (platform === 'win32')
    return start(spawn, 'cmd.exe', ['/d', '/c', 'start', 'UTAM monitor', 'node', 'bin\\utam-kit.js', 'monitor'], { wait: true, cwd });
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return false;
  for (const [command, flag] of [['x-terminal-emulator', '-e'], ['gnome-terminal', '--']])
    if (await start(spawn, command, [flag, node, bin, 'monitor'], { cwd })) return true;
  return false;
}

module.exports = { openFile, openMonitorWindow };
