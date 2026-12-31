// Short questions on the terminal, with the native readline. Only a person ever sees one.
const readline = require('node:readline');
const { inCI } = require('./evidence');

function interactive({ input = process.stdin, output = process.stdout, env = process.env, args = [] } = {}) {
  return Boolean(input.isTTY && output.isTTY) && !inCI(env) && !args.includes('--yes') && !args.includes('--no-input');
}

const cancelled = () => Object.assign(new Error('Cancelado.'), { cancelled: true, exitCode: 130 });

// close() gives the terminal back, so that Ctrl+C is a signal again while the run goes on.
function prompter({ input = process.stdin, output = process.stdout } = {}) {
  const rl = readline.createInterface({ input, output });
  const lines = [];
  let waiting, ended = false;
  const settle = () => {
    if (!waiting || !(lines.length || ended)) return;
    const { resolve, reject } = waiting;
    waiting = undefined;
    if (lines.length) resolve(lines.shift().trim()); else reject(cancelled());
  };
  rl.on('line', line => { lines.push(line); settle(); });
  rl.on('close', () => { ended = true; settle(); });
  rl.on('SIGINT', () => { output.write('\n'); lines.length = 0; rl.close(); });
  function ask(text) {
    return new Promise((resolve, reject) => {
      output.write(text);
      waiting = { resolve, reject };
      settle();
    });
  }
  async function confirm(text, fallback) {
    for (;;) {
      const answer = (await ask(text + (fallback ? ' [S/n] ' : ' [s/N] '))).toLowerCase();
      if (!answer) return fallback;
      if (['s', 'sim', 'y'].includes(answer)) return true;
      if (['n', 'não', 'nao'].includes(answer)) return false;
    }
  }
  // Returns the index of the option. An empty answer takes the fallback, when there is one.
  async function choose(text, options, fallback) {
    output.write(text + '\n' + options.map((option, index) => '  [' + (index + 1) + '] ' +
      (index === fallback ? option.toUpperCase() : option)).join('\n') + '\n');
    for (;;) {
      const answer = await ask('Opção' + (fallback === undefined ? '' : ' [' + (fallback + 1) + ']') + ': ');
      if (!answer && fallback !== undefined) return fallback;
      const index = Number(answer) - 1;
      if (Number.isInteger(index) && index >= 0 && index < options.length) return index;
    }
  }
  return { ask, confirm, choose, close: () => rl.close() };
}

module.exports = { interactive, prompter };
