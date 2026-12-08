// Run from the repository root with Playwright installed; see the accompanying record.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = process.cwd();
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/account') {
    res.setHeader('content-type', 'text/html');
    return res.end('<h1 id="support-project">Stub support page</h1>');
  }
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!/^(index\.html|workbench\.js|workbench\.css|site\.css)$/.test(name)) {
    res.statusCode = 404; return res.end();
  }
  res.setHeader('content-type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html');
  fs.createReadStream(path.join(root, name)).pipe(res);
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({headless: true});
    for (const viewport of [{width: 1280, height: 800}, {width: 375, height: 667}]) {
      const context = await browser.newContext({viewport, acceptDownloads: true});
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (route.request().resourceType() === 'script' && url.pathname !== '/workbench.js') return route.abort();
        if (url.origin !== origin) return route.abort();
        return route.continue();
      });
      await context.addInitScript(() => {
        window.testOutcome = 'success';
        window.AudiobookBook = {
          plain: text => ({title:'Test book', author:'', language:'en', chapters:[{title:'Chapter', text, supplementary:false}]}),
          words: text => text.split(/\s+/).length,
          narration: text => text,
          exportReview: async () => new Blob(['review'])
        };
        window.AudiobookModes = {voices: () => [['af_heart','Heart']], note: () => 'Free', sample: () => '', label: () => 'Fast'};
        window.AudiobookGeneration = {start() {}, message() {}, end() {}, invalidate() {}};
        window.AudiobookOutput = {
          supportedM4b: async () => false,
          podcastBase() {},
          packageAudio: async () => ({blob:new Blob(['test audiobook']), preview:new Blob(['test audio']), extension:'zip', label:'MP3 ZIP', duration:1})
        };
        window.JSZip = {loadAsync: async () => ({file: () => ({async: async () => JSON.stringify([{title:'Chapter', file:'001.mp3'}])})})};
        window.Worker = class {
          postMessage() {
            if (window.testOutcome === 'cancel') return;
            setTimeout(() => this.onmessage({data: window.testOutcome === 'failure' ? {error:'controlled failure'} : {zip:new Blob(['stub'])}}), 0);
          }
          terminate() {}
        };
      });
      const page = await context.newPage();
      await page.goto(origin + '/');
      await page.locator('.work-paste summary').click();
      await page.locator('#source').fill('A short sample for the controlled test.');
      await page.locator('#review').click();
      await page.locator('#chapters-next').click();
      await page.locator('#audio-next').click();
      const dialog = page.locator('dialog.support-prompt');
      const generate = async outcome => {
        await page.evaluate(value => { window.testOutcome = value; }, outcome);
        await page.locator('#generate').click();
      };
      await generate('failure');
      await page.locator('#export-status').getByText('Generation failed:', {exact:false}).waitFor();
      assert.equal(await dialog.count(), 0, 'failure must not show prompt');
      await generate('cancel');
      await page.locator('#cancel').click();
      await page.locator('#export-status').getByText('Generation canceled.', {exact:false}).waitFor();
      assert.equal(await dialog.count(), 0, 'cancel must not show prompt');
      await generate('success');
      await dialog.waitFor({state:'visible'});
      assert.equal(await dialog.count(), 1);
      assert.match(await dialog.innerText(), /voluntary \$3 one-time payment/i);
      assert.match(await dialog.innerText(), /not renew automatically/i);
      assert.equal(await dialog.locator('a').getAttribute('href'), '/account#support-project');
      assert.equal(await dialog.locator('a').getAttribute('target'), '_blank');
      assert.equal(await page.evaluate(() => document.activeElement?.closest('dialog')?.className), 'support-prompt');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'A');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'BUTTON');
      const popupPromise = page.waitForEvent('popup');
      await dialog.locator('a').click();
      const popup = await popupPromise;
      await popup.waitForLoadState();
      assert.equal(popup.url(), origin + '/account#support-project');
      await popup.close();
      await dialog.locator('button').click();
      await dialog.waitFor({state:'detached'});
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'complete-title');
      assert.equal(await page.locator('#result-player').isVisible(), true);
      const downloadPromise = page.waitForEvent('download');
      await page.locator('#export-link').click();
      const download = await downloadPromise;
      assert.equal(download.suggestedFilename(), 'Test book.zip');
      assert.equal(await download.failure(), null);
      await page.locator('#other-chapters').click();
      await page.locator('#chapters-next').click();
      await page.locator('#audio-next').click();
      await generate('success');
      await dialog.waitFor({state:'visible'});
      assert.equal(await dialog.count(), 1, 'one prompt per successful run');
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'detached'});
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'complete-title');
      await page.locator('.work-steps [data-go="4"]').click();
      await page.locator('.work-steps [data-go="5"]').click();
      assert.equal(await dialog.count(), 0, 'revisiting results must not reopen prompt');
      assert.equal(await page.locator('.site-footer a[href="/account#support-project"]').count(), 1);
      assert.equal(await page.locator('[data-step="5"] a[href="/account#support-project"]').count(), 1);
      console.log(`PASS controlled browser flow ${viewport.width}x${viewport.height}`);
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
