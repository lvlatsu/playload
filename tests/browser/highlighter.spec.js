import { test, expect } from './fixtures.js';
import { encode } from '../../src/payload.js';

async function startProfile(page) {
  const session = await page.context().newCDPSession(page);
  await session.send('Profiler.enable');
  await session.send('Profiler.setSamplingInterval', { interval: 1000 });
  await session.send('Profiler.start');
  await session.send('Profiler.startPreciseCoverage', {
    callCount: true,
    detailed: true,
  });
  return session;
}

async function stopProfile(session) {
  const coverage = await session.send('Profiler.takePreciseCoverage');
  await session.send('Profiler.stopPreciseCoverage');
  const { profile } = await session.send('Profiler.stop');
  await session.detach();

  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const selfTime = new Map();
  const sampleCounts = new Map();
  for (let index = 0; index < (profile.samples?.length ?? 0); index++) {
    const id = profile.samples[index];
    selfTime.set(id, (selfTime.get(id) ?? 0) + (profile.timeDeltas?.[index] ?? 0));
    sampleCounts.set(id, (sampleCounts.get(id) ?? 0) + 1);
  }

  const cpu = [...selfTime].map(([id, microseconds]) => {
    const node = nodes.get(id);
    const frame = node.callFrame;
    return {
      function: frame.functionName || '(anonymous)',
      url: frame.url.split('/').slice(-2).join('/'),
      line: frame.lineNumber + 1,
      samples: sampleCounts.get(id) ?? 0,
      selfMs: Math.round(microseconds / 100) / 10,
    };
  }).sort((a, b) => b.selfMs - a.selfMs).slice(0, 30);

  const calls = [];
  for (const script of coverage.result) {
    for (const fn of script.functions) {
      const count = fn.ranges[0]?.count ?? 0;
      if (count > 0) calls.push({
        function: fn.functionName || '(anonymous)',
        url: script.url.split('/').slice(-2).join('/'),
        calls: count,
      });
    }
  }
  calls.sort((a, b) => b.calls - a.calls);

  console.log('CPU PROFILE — self time (sampled)', JSON.stringify(cpu));
  console.log('FUNCTION CALL COUNTS', JSON.stringify(calls.slice(0, 30)));
}

test('line numbers are opt-in and remain aligned for large sources', async ({
  page,
}) => {
  test.setTimeout(90000);
  for (const prefix of [
    '//' + ' '.repeat(200000) + '\n',
    '\n'.repeat(200000),
    '\n'.repeat(1000000),
  ]) {
    const source = prefix + 'function tick() { cls(4); }';
    const { hash } = await encode(source);
    await page.goto('about:blank');
    const profiler = await startProfile(page);
    const started = Date.now();
    await page.goto('/playload/app/' + hash);
    await expect(page.locator('#start-game')).toBeVisible({ timeout: 3000 });
    await expect(page.locator('#editor')).toHaveValue(source);
    expect(
      await page.evaluate(() =>
        performance.getEntriesByName('playload:history-scroll-top-start').length +
        performance.getEntriesByName('playload:history-scroll-left-start').length,
      ),
    ).toBe(0);
    expect(
      await page.evaluate(() =>
        performance.getEntriesByName('playload:fit-game-viewport-width-start').length,
      ),
    ).toBe(0);
    expect(
      await page.evaluate(() =>
        performance.getEntriesByName('playload:status-animation-cancel-start').length,
      ),
    ).toBe(0);
    expect(
      await page.evaluate(() =>
        performance.getEntriesByName('playload:focus-game-bounds-start').length,
      ),
    ).toBe(0);
    console.log('STARTUP PROFILE', JSON.stringify(await page.evaluate(() => ({
      navigation: (() => { const n = performance.getEntriesByType('navigation')[0]; return n && {
        responseEnd: Math.round(n.responseEnd), domInteractive: Math.round(n.domInteractive),
        domContentLoaded: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd),
      }; })(),
      marks: performance.getEntriesByType('mark')
        .filter((entry) => entry.name.startsWith('playload:'))
        .map((entry) => [entry.name, Math.round(entry.startTime)]),
    }))));
    await stopProfile(profiler);
    console.log('PROFILED STARTUP WALL TIME', Date.now() - started, 'ms');
    expect(await page.locator('#editor-lines')).toBeHidden();
    expect(
      await page.locator('#editor').evaluate((editor) => getComputedStyle(editor).color),
    ).not.toBe('rgba(0, 0, 0, 0)');
    if (prefix.length >= 1000000) continue;
    await page.locator('#line-numbers-toggle').click();
    const numbers = page.locator('#editor-line-numbers');
    await expect(page.locator('#editor-lines')).toBeVisible();
    if (prefix.length < 1000000)
      expect((await numbers.textContent()).split('\n').length).toBeLessThan(100);
    await page.locator('#editor').evaluate((editor) => {
      editor.scrollTop = editor.scrollHeight;
    });
    const count = source.split('\n').length;
    await expect(numbers).toHaveText(new RegExp(`(?:^|\\n)${count}$`));
    expect(
      await numbers.evaluate((numbers) => {
        const text = numbers.lastChild;
        const range = document.createRange();
        range.setStart(text, text.textContent.lastIndexOf('\n') + 1);
        range.setEnd(text, text.textContent.length);
        const label = range.getBoundingClientRect(),
          editor = document.getElementById('editor').getBoundingClientRect();
        return label.top >= editor.top && label.bottom <= editor.bottom;
      }),
    ).toBe(true);
    await page.locator('#editor').fill('function tick() { cls(5); }');
    await expect(page.locator('#editor-highlight .token.keyword')).toHaveCount(1);
    await expect(numbers).toHaveText('1');
  }
});

test('a pathological shared source cannot block the editor before Play', async ({ page }) => {
  const source = `let ${'a'.repeat(40000)} = 1; function tick() { cls(4); }`;
  const { hash } = await encode(source);
  await page.addInitScript(() => {
    window.longTasks = [];
    if (PerformanceObserver.supportedEntryTypes.includes('longtask'))
      new PerformanceObserver((list) =>
        window.longTasks.push(...list.getEntries().map((entry) => entry.duration)),
      ).observe({ type: 'longtask', buffered: true });
  });
  const profiler = await startProfile(page);
  const started = Date.now();
  await page.goto('/playload/app/' + hash);
  await expect(page.locator('#start-game')).toBeVisible({ timeout: 3000 });
  await expect(page.locator('#editor')).toHaveValue(source);
  await stopProfile(profiler);
  console.log('PROFILED PATHOLOGICAL STARTUP WALL TIME', Date.now() - started, 'ms');
  await page.locator('#info-tab').click({ timeout: 1000 });
  await expect(page.locator('#info')).toBeVisible();
  await page.waitForTimeout(650);
  console.log('LONG TASKS', JSON.stringify(await page.evaluate(() => window.longTasks)));
  await page.locator('#play-tab').click();
  const replacement = 'function tick() { cls(4); } // <img src=x onerror=alert(1)>';
  await page.locator('#editor').fill(replacement);
  await expect(page.locator('#editor-highlight .token.keyword')).toHaveCount(1);
  await expect(page.locator('#editor-highlight')).toHaveText(replacement + '\n');
  await expect(page.locator('#editor-highlight img')).toHaveCount(0);
  await page.locator('#run').click();
  await expect(page.locator('#pause')).toBeEnabled();
});
