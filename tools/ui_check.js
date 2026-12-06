/* Minimal CDP smoke test for the talent calculator. */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const events = [];
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      events.push({ type: 'console', level: msg.params.type, args: msg.params.args.map((a) => a.value ?? a.description) });
    } else if (msg.method === 'Runtime.exceptionThrown') {
      events.push({ type: 'exception', text: msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text });
    } else if (msg.method === 'Log.entryAdded') {
      events.push({ type: 'log', level: msg.params.entry.level, text: msg.params.entry.text });
    }
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'evaluate failed');
    return result.result.value;
  };

  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:8099/' });
  await sleep(3000);

  const results = {};
  results.treeCount = await evaluate("document.querySelectorAll('#trees .tree').length");
  results.talentCount = await evaluate("document.querySelectorAll('#trees .talent').length");
  results.versionText = await evaluate("document.querySelector('#versionText').textContent");
  results.buildLabel = await evaluate("document.querySelector('#buildLabel').textContent");
  results.points0 = await evaluate("document.querySelector('#pointsSpent').textContent");

  // First available talent in Discipline: add 5 points.
  results.firstTile = await evaluate(`(() => {
    const tile = document.querySelector('.tree[data-tree="0"] .talent:not(.is-locked)');
    if (!tile) return null;
    const id = tile.dataset.id;
    for (let i = 0; i < 5; i++) tile.click();
    return { id, rank: tile.querySelector('.rank').textContent, maxed: tile.classList.contains('is-maxed') };
  })()`);

  results.pointsAfter5 = await evaluate("document.querySelector('#pointsSpent').textContent");
  results.treePointsAfter5 = await evaluate("document.querySelector('.tree[data-tree=\"0\"] [data-tree-points]').textContent.trim()");

  // Row 1 should now be unlocked; add one point to the first unlocked row-1 tile.
  results.row1 = await evaluate(`(() => {
    const tiles = [...document.querySelectorAll('.tree[data-tree="0"] .talent')];
    const target = tiles.find(t => t.style.gridRow === '2' && !t.classList.contains('is-locked'));
    if (!target) return null;
    target.click();
    return { id: target.dataset.id, rank: target.querySelector('.rank').textContent };
  })()`);

  results.pointsAfter6 = await evaluate("document.querySelector('#pointsSpent').textContent");

  // Right-click a row-0 point: should be blocked because row 1 has a point.
  results.removeBlocked = await evaluate(`(() => {
    const tiles = [...document.querySelectorAll('.tree[data-tree="0"] .talent')];
    const target = tiles.find(t => t.style.gridRow === '1' && t.querySelector('.rank').textContent !== '0/5' && t.querySelector('.rank').textContent !== '0/2' && t.querySelector('.rank').textContent !== '0/3');
    if (!target) return null;
    const before = target.querySelector('.rank').textContent;
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    return { before, after: target.querySelector('.rank').textContent, toast: document.querySelector('#toast').textContent };
  })()`);

  // Remove row-1 point, then row-0 point should be removable.
  results.removeRow1 = await evaluate(`(() => {
    const tiles = [...document.querySelectorAll('.tree[data-tree="0"] .talent')];
    const target = tiles.find(t => t.style.gridRow === '2' && t.querySelector('.rank').textContent === '1/3');
    if (!target) return null;
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    return { rank: target.querySelector('.rank').textContent, points: document.querySelector('#pointsSpent').textContent };
  })()`);

  results.hash = await evaluate("location.hash");
  results.toast = await evaluate("document.querySelector('#toast').textContent");
  results.exceptions = events.filter((e) => e.type === 'exception');
  results.consoleErrors = events.filter((e) => e.type === 'console' && e.level === 'error');
  results.logErrors = events.filter((e) => e.type === 'log' && e.level === 'error');

  console.log(JSON.stringify(results, null, 2));
  ws.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
