import type { Report } from './core.ts';

export function printJson(report: Report, synthetic: boolean): void {
  console.log(JSON.stringify({ synthetic, ...report }, null, 2));
}

export function printText(report: Report, synthetic: boolean): void {
  const { coverage } = report;
  console.log(synthetic ? 'DEMO | synthetic' : 'LOCAL | observed records only');
  console.table(report.usage);
  console.log('Requests:', report.requests, '| Repeated Read signals:', report.repeatReadSignals);
  console.log(
    'Coverage:',
    coverage.complete ? 'no known gaps in selected files' : `INCOMPLETE (${coverage.incomplete.join(', ')})`,
  );
  if (coverage.uncertain.length) console.log('Uncertain:', coverage.uncertain.join(', '));
  const { byDay, tools, insights } = report;
  if (byDay) {
    console.log('By day | time zone:', byDay.timeZone);
    console.table(byDay.days);
    console.log('By session and day:');
    console.table(byDay.sessions);
  }
  if (tools) {
    console.log('Tools | UTF-8 bytes, not tokens. Largest results first:');
    console.table(tools.rows);
    for (const limitation of tools.limitations) console.log('-', limitation);
  }
  if (insights) {
    const { repeatedReads, failures, limitations } = insights;
    console.log(`Insights | ${insights.toolCalls} tool calls, ${insights.missingResults} without a clear result`);
    console.log('Repeated reads:', repeatedReads);
    console.log('Failures:', failures);
    for (const limitation of limitations) console.log('-', limitation);
  }
  console.log('Diagnostics:', report.stats);
  console.log('Counts include cache. No billing, quota or savings inference.');
}
