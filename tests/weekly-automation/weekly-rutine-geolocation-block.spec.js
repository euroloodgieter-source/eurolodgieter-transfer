const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');

// Function to read URLs from CSV
const CSV_PATH = path.join(__dirname, 'list.csv');
const REPORT_PATH = path.join(__dirname, 'test-report-latest.html');

async function readUrlsFromCSV() {
  return new Promise((resolve, reject) => {
    const urls = [];
    fs.createReadStream(CSV_PATH)
      .pipe(csv({ headers: false }))
      .on('data', (row) => {
        // Get first column (URL)
        const url = Object.values(row)[0];
        if (url && url.trim()) {
          urls.push(url.trim());
        }
      })
      .on('end', () => {
        resolve(urls);
      })
      .on('error', reject);
  });
}

test.describe('Multi-URL BetaNews Test', () => {
  test.setTimeout(1200000);
  let urls = [];
  let results = [];
  let totalEnglish = 0;
  let totalGerman = 0;
  let totalSuccess = 0;
  let totalErrors = 0;
  let startTimeMs = 0;

  // Load URLs before all tests
  test.beforeAll(async () => {
    urls = await readUrlsFromCSV();
    console.log(`📋 Loaded ${urls.length} URLs from CSV`);
  });

  // Iterate all URLs from CSV
  test('Test all URLs from CSV', { timeout: 1200000 }, async ({ browser }) => {
    expect(urls.length).toBeGreaterThan(0);
    startTimeMs = Date.now();
    
    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      const urlIndex = i + 1;
      
      console.log(`🔍 Testing URL ${urlIndex}/${urls.length}: ${url}`);
      
      // Isolate each URL in a separate context so failures do not leak
      const context = await browser.newContext();
      const page = await context.newPage();
      try {
        // Test 1: Normal access with retry
        let retryCount = 0;
        let success = false;
        
        while (retryCount < 2 && !success) {
          try {
            await page.goto(url, { timeout: 60000 });
            await page.waitForLoadState('domcontentloaded', { timeout: 30000 });
            success = true;
          } catch (retryError) {
            retryCount++;
            if (retryCount < 2) {
              console.log(`🔄 URL ${urlIndex} - retry ${retryCount}/2: ${url}`);
              await page.waitForTimeout(2000); // wait 2 seconds before retry
            } else {
              throw retryError;
            }
          }
        }
        
        // Check if the page loads successfully
        const title = await page.title();
        expect(title).toBeTruthy();
        expect(title.length).toBeGreaterThan(0);
        
        // Check if main content is present
        const hasContent = await page.locator('h1, h2, article, .article, main, .content').count() > 0;
        expect(hasContent).toBeTruthy();
        
        console.log(`✅ URL ${urlIndex} - normal access verified`);
        
        // Check if page is in German language (simple heuristic)
        const bodyText = await page.locator('body').textContent();
        const germanWords = ['der ', 'die ', 'das ', 'und ', 'ist ', 'nicht ', 'mit ', 'für ', 'von ', 'auf ', 'eine ', 'ein ', 'sie ', 'ich ', 'wir ', 'haben ', 'sind ', 'können ', 'werden ', 'müssen '];
        const englishWords = ['the ', 'and ', 'is ', 'not ', 'with ', 'for ', 'from ', 'on ', 'a ', 'an ', 'she ', 'i ', 'we ', 'have ', 'are ', 'can ', 'will ', 'must '];
        
        let germanCount = 0;
        let englishCount = 0;
        
        germanWords.forEach(word => {
          if (bodyText.toLowerCase().includes(word)) germanCount++;
        });
        
        englishWords.forEach(word => {
          if (bodyText.toLowerCase().includes(word)) englishCount++;
        });
        
        const isGerman = germanCount > englishCount && germanCount > 2;
        
        let languageLabel = '🇺🇸 EN';
        if (isGerman) {
          languageLabel = '🇩🇪 DE';
          console.log(`🇩🇪 URL ${urlIndex} - German language detected`);
          
          // Test 2: German region restriction (Darmstadt)
          const urlWithRegion = url + '?x-cf-ip-region-code=Darmstadt';
          await page.goto(urlWithRegion, { timeout: 60000 });
          await page.waitForLoadState('domcontentloaded', { timeout: 30000 });
          
          // Check if German restriction message appears
          const restrictedBodyText = await page.locator('body').textContent();
          const hasGermanMessage = restrictedBodyText.includes('Bitten entschuldigen Sie!');
          
          const regionalResult = hasGermanMessage ? '✅ Darmstadt' : '⚠️ No restriction';
          console.log(hasGermanMessage
            ? `✅ URL ${urlIndex} - German region restriction message found`
            : `⚠️ URL ${urlIndex} - No German restriction message found (may not be restricted)`);
          results.push({
            index: urlIndex,
            url,
            language: languageLabel,
            normalAccess: '✅',
            regionalRestriction: regionalResult,
            status: '✅ PASS',
            param: '?x-cf-ip-region-code=Darmstadt'
          });
          totalGerman++;
          totalSuccess++;
        } else {
          console.log(`🇺🇸 URL ${urlIndex} - English language detected`);
          
          // Test 2: PA region restriction
          const urlWithRegion = url + '?x-cf-ip-region-code=PA';
          await page.goto(urlWithRegion, { timeout: 60000 });
          await page.waitForLoadState('domcontentloaded', { timeout: 30000 });
          
          // Check if "Sorry!" message appears on the page
          const restrictedBodyText = await page.locator('body').textContent();
          const hasSorryMessage = restrictedBodyText.toLowerCase().includes('sorry');
          
          if (hasSorryMessage) {
            console.log(`✅ URL ${urlIndex} - PA region restriction message found`);
          } else {
            console.log(`⚠️ URL ${urlIndex} - No "Sorry!" message found (may not be restricted)`);
          }
          const regionalResult = hasSorryMessage ? '✅ PA' : '⚠️ No restriction';
          results.push({
            index: urlIndex,
            url,
            language: languageLabel,
            normalAccess: '✅',
            regionalRestriction: regionalResult,
            status: '✅ PASS',
            param: '?x-cf-ip-region-code=PA'
          });
          totalEnglish++;
          totalSuccess++;
        }
      } catch (error) {
        if (error.message.includes('Browser closed') || error.message.includes('Target page, context or browser has been closed')) {
          console.log(`❌ URL ${urlIndex} - Browser closed error (page may be problematic): ${url}`);
          results.push({
            index: urlIndex,
            url,
            language: '-',
            normalAccess: '❌ Browser closed',
            regionalRestriction: '-',
            status: '❌ FAIL',
            param: '-'
          });
          totalErrors++;
        } else if (error.message.includes('timeout')) {
          console.log(`⏰ URL ${urlIndex} - Timeout error (page too slow): ${url}`);
          results.push({
            index: urlIndex,
            url,
            language: '-',
            normalAccess: '❌ Timeout',
            regionalRestriction: '-',
            status: '❌ FAIL',
            param: '-'
          });
          totalErrors++;
        } else {
          console.log(`❌ URL ${urlIndex} - Other error: ${error.message}`);
          results.push({
            index: urlIndex,
            url,
            language: '-',
            normalAccess: `❌ ${error.message}`,
            regionalRestriction: '-',
            status: '❌ FAIL',
            param: '-'
          });
          totalErrors++;
        }
        // Continue with next URL instead of failing the entire test
      } finally {
        // Always close context to clear state
        try { await context.close(); } catch { /* ignore */ }
      }
    }
    
    const durationSec = ((Date.now() - startTimeMs) / 1000).toFixed(1);
    console.log(`📊 Summary: Tested ${urls.length} URLs`);

    // Build HTML report
    const sortedResults = results.sort((a, b) => a.index - b.index);
    const tableRows = sortedResults.map(r => {
      const statusClass = r.status.includes('PASS') ? 'pass' : r.status.includes('FAIL') ? 'fail' : 'partial';
      return `    <tr class="${statusClass}">
      <td>${r.index}</td>
      <td><a href="${r.url}" target="_blank">${r.url}</a></td>
      <td>${r.language}</td>
      <td>${r.normalAccess}</td>
      <td>${r.regionalRestriction}</td>
      <td>${r.status}</td>
      <td>${r.param}</td>
    </tr>`;
    }).join('\n');

    const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Test Report - Multi-URL BetaNews Test</title>
  <style>
    body {
      font-family: Arial, sans-serif;
      margin: 20px;
      background-color: #f5f5f5;
    }
    .container {
      max-width: 1400px;
      margin: 0 auto;
      background-color: white;
      padding: 20px;
      border-radius: 8px;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    }
    h1 {
      color: #333;
      border-bottom: 3px solid #4CAF50;
      padding-bottom: 10px;
    }
    .summary {
      background-color: #f9f9f9;
      padding: 15px;
      border-radius: 5px;
      margin: 20px 0;
    }
    .summary h2 {
      margin-top: 0;
      color: #555;
    }
    .summary ul {
      list-style-type: none;
      padding: 0;
    }
    .summary li {
      padding: 5px 0;
      font-size: 14px;
    }
    .summary strong {
      color: #333;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 20px;
      font-size: 13px;
    }
    th {
      background-color: #4CAF50;
      color: white;
      padding: 12px;
      text-align: left;
      font-weight: bold;
    }
    td {
      padding: 10px;
      border-bottom: 1px solid #ddd;
    }
    tr:hover {
      background-color: #f5f5f5;
    }
    tr.pass {
      background-color: #e8f5e9;
    }
    tr.fail {
      background-color: #ffebee;
    }
    tr.partial {
      background-color: #fff3e0;
    }
    a {
      color: #2196F3;
      text-decoration: none;
    }
    a:hover {
      text-decoration: underline;
    }
    .date {
      color: #666;
      font-style: italic;
      margin-bottom: 20px;
    }
  </style>
</head>
<body>
  <div class="container">
    <h1>📊 Test Report Table - Multi-URL BetaNews Test</h1>
    <div class="date">Date: ${new Date().toISOString().replace('T',' ').slice(0,19)}</div>
    
    <div class="summary">
      <h2>📈 Summary</h2>
      <ul>
        <li><strong>Total URLs:</strong> ${urls.length}</li>
        <li><strong>Succeeded:</strong> ${totalSuccess}</li>
        <li><strong>Errors/Timeouts:</strong> ${totalErrors}</li>
        <li><strong>English pages:</strong> ${totalEnglish}</li>
        <li><strong>German pages:</strong> ${totalGerman}</li>
        <li><strong>Execution time:</strong> ~${durationSec}s</li>
      </ul>
    </div>

    <h2>📋 Detailed Results</h2>
    <table>
      <thead>
        <tr>
          <th>#</th>
          <th>URL</th>
          <th>Language</th>
          <th>Normal Access</th>
          <th>Regional Restriction</th>
          <th>Status</th>
          <th>Parameter</th>
        </tr>
      </thead>
      <tbody>
${tableRows}
      </tbody>
    </table>
  </div>
</body>
</html>`;

    try {
      fs.writeFileSync(REPORT_PATH, htmlContent, 'utf8');
      console.log(`📝 Saved report to ${REPORT_PATH}`);
    } catch (err) {
      console.log(`⚠️ Failed to write report: ${err.message}`);
    }
  });
});
