const {site,assert}=require('./helpers.cjs');
(async()=>{
 await site(async page=>{
  for(const theme of ['light','dark']){
   await page.setViewportSize({width:1440,height:1000});
   if(await page.locator('html').getAttribute('data-theme')!==theme)await page.locator('#theme').click();
   for(const width of [3440,1920,1440,1024,768,390,320]){
    await page.setViewportSize({width,height:1000});
    await page.locator('[data-view="explorer"]').click();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${width}`);
    const search=await page.locator('#search').boundingBox();assert.ok(search.x>=0&&search.x+search.width<=width);
    if(width===1024){
     const count=page.locator('#nav-count');
     assert.equal(await count.evaluate(element=>{
      const text=document.createRange();
      text.selectNodeContents(element);
      return text.getClientRects().length;
     }),1,'The device count stays on one line in the narrow sidebar');
    }
    if(width>=1920){
     const table=await page.locator('.table-scroll table').boundingBox();
     const name=await page.locator('#sort-name').boundingBox();
     const score=await page.locator('#sort-score').boundingBox();
     assert.ok(table.width<=1120&&name.width>score.width,'On wide screens the table is capped and names get more space than scores');
    }
    if(width<=390){
     assert.ok(search.y+search.height<640,'Search should fit on the first mobile screen');
     assert.ok(await page.locator('#theme').isVisible(),'Theme switch should be available on mobile');
     const table=await page.locator('.table-scroll').boundingBox();
     const overview=await page.locator('.overview').boundingBox();
     assert.ok(overview.y>=table.y+table.height,'Dataset overview should follow the device results');
    }
    await page.locator('[data-view="comparison"]').click();await page.locator('[data-compare-mode="devices"]').click();
    const before=await page.locator('#main').boundingBox();
    const button=await page.locator('.compare-empty .button').boundingBox();assert.ok(button.height>=44);
    await page.locator('[data-compare-mode="rubrics"]').click();const after=await page.locator('#main').boundingBox();
    assert.equal(before.width,after.width);assert.equal(before.x,after.x);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'Rubric overflow '+width);
    await page.locator('.footer-about').click();assert.ok(await page.locator('#about-view').isVisible());
   }
  }
  await page.setViewportSize({width:320,height:780});
  await page.locator('[data-view="explorer"]').click();
  await page.addStyleTag({content:'* {line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important} p {margin-bottom:2em!important}'});
  assert.equal(await page.locator('.distribution').evaluate(chart => {
    const bounds = chart.getBoundingClientRect();
    return [...chart.querySelectorAll('button:not([hidden])')].every(button => {
      const target = button.getBoundingClientRect();
      return target.x >= bounds.x && target.right <= bounds.right;
    });
  }), true, 'Chart controls stay within the chart with WCAG text spacing');
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 });
 console.log('320-3440px layouts in both themes, minimum target sizes and no comparison-width jump passed');
})().catch(e=>{console.error(e);process.exit(1);});
