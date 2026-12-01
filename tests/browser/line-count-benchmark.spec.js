import { test } from './fixtures.js';

test('benchmark full line counting against incremental counting', async ({ page }) => {
  await page.goto('about:blank');
  const results = await page.evaluate(() => {
    const sizes = [10000, 100000, 1000000];
    const measure = (fn, rounds = 7) => {
      const times = [];
      fn();
      for (let i = 0; i < rounds; i++) {
        const start = performance.now();
        fn();
        times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      return Number(times[Math.floor(times.length / 2)].toFixed(3));
    };
    return sizes.map((size) => {
      const source = '\\n'.repeat(size);
      let checksum = 0;
      const replace = measure(() => {
        checksum += source.length - source.replace(/\\n/g, '').length + 1;
      });
      const match = measure(() => {
        checksum += (source.match(/\\n/g)?.length ?? 0) + 1;
      });
      const loop = measure(() => {
        let count = 1;
        for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) count++;
        checksum += count;
      });
      const incremental = measure(() => {
        // Simulate applying one known inserted/deleted newline to a cached total.
        let count = size + 1;
        count += 1;
        count -= 1;
        checksum += count;
      }, 1000);
      return { characters: size, replaceMs: replace, matchMs: match, loopMs: loop, incremental1000Ms: incremental };
    });
  });
  console.log('LINE_COUNT_BENCHMARK ' + JSON.stringify(results));
});
