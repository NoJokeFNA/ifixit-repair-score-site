const {readFile} = require('node:fs/promises');
const {site, device, assert} = require('./helpers.cjs');

const source = {
 model_number: 'A3520', registration_id: 2402623, repairability_class: 'C', index: 2.82,
 source_url: 'https://eprel.ec.europa.eu/qr/2402623',
 evidence_url: 'https://www.apple.com/de/iphone-17/specs/',
};
const reviewed = {status: 'matched', repairability_class: 'C', index: 2.82, checked_on: '2026-12-16', sources: [source]};
const options = {query: '?view=method&size=8', overrides: {
 'devices_with_scores.json': [
  device('No EU Rating', 9),
  {...device('Variant Phone', 8), eprel_repairability: {...reviewed, status: 'variant_specific', index: null, repairability_class: null}},
  {...device('iPhone 17', 7), eprel_repairability: reviewed},
  {...device('Another EU Phone', 6), eprel_repairability: {...reviewed, repairability_class: 'B', index: 3.5}},
 ],
 'images.json': {},
}};
const params = page => new URL(page.url()).searchParams;
(async () => {
 await site(async page => {
  await page.locator('#method-view').waitFor();
  assert.equal(new URL(page.url()).search, '?view=method');
  await page.locator('[data-method-system="eprel"]').click();
  await page.locator('#eprel-method-title').waitFor();
  assert.equal(new URL(page.url()).search, '?view=method&method=eprel');
  await page.locator('[data-view="explorer"]').click();
  await page.locator('#page-size').selectOption('25');
  await page.locator('[data-chart-system="eprel"]').click();
  assert.equal(params(page).get('size'), '25');
  assert.equal(await page.locator('#stat-eprel').textContent(), '2');
  assert.deepEqual(await page.locator('.device-name').allTextContents(), ['Another EU Phone', 'iPhone 17']);
  await page.locator('#histogram [data-score="2"]').click();
  assert.deepEqual(await page.locator('.device-name').allTextContents(), ['iPhone 17']);
  await page.reload();
  await page.locator('#histogram [data-score="2"][aria-pressed="true"]').waitFor();
  await page.locator('.device-name').click();
  assert.match(await page.locator('.eprel-detail-rating').innerText(), /Class C.*2\.82 \/ 5/);
  assert.equal(await page.locator('.eprel-source .source-link').getAttribute('href'), source.source_url);
  assert.match(await page.locator('.eprel-source').innerText(), /A3520/);
  await page.locator('#close-detail').click();
  const download = page.waitForEvent('download');
  await page.locator('#export').click();
  const csv = await readFile(await (await download).path(), 'utf8');
  assert.ok(csv.includes('"EU repairability class"'));
  assert.ok(csv.includes('"C","2.82","matched","A3520","' + source.source_url + '"'));
  await page.locator('.row-select').check();
  await page.locator('#open-comparison').click();
  assert.match(await page.locator('.compare-card').innerText(), /EU REPAIRABILITY\nClass C/);
  assert.equal(params(page).has('size'), false);
  await page.goBack();
  assert.equal(await page.locator('#page-size').inputValue(), '25');
  await page.locator('#clear-score-filter').click();
  await page.locator('[data-scope="all"]').click();
  assert.match(await page.locator('tr').filter({hasText: 'Variant Phone'}).innerText(), /Varies by model/);
 }, options);
 console.log('EPREL display, filter, sorting, evidence, export and method URL passed');
})().catch(error => { console.error(error); process.exit(1); });
