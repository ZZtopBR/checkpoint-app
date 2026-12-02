/**
 * sprint-utils.js — Parser de labels de Sprint do Monday
 *
 * Labels formato Monday dropdown:
 *   "S01 02-06/Mar"        → mesmo mês
 *   "S05 30Mar-03/Abr"     → cross-month
 *   "S09 27Abr-01/Mai"     → cross-month
 *
 * Ano fixo: 2026 (É1 Preparação).
 * Sprints sempre Seg-Sex (5 dias úteis).
 *
 * @version 1.0.0
 * @date 2026-03-03
 */

const SprintUtils = (() => {

  // Year of the sprint calendar: from the board profile (scripts/setup-board.js)
  const YEAR = (typeof window !== 'undefined' && window.BOARD_PROFILE && window.BOARD_PROFILE.sprintYear) || 2026;

  // Portuguese month abbreviations, plus the English ones that differ
  const MONTH_MAP = {
    'jan': '01', 'fev': '02', 'mar': '03', 'abr': '04',
    'mai': '05', 'jun': '06', 'jul': '07', 'ago': '08',
    'set': '09', 'out': '10', 'nov': '11', 'dez': '12',
    'feb': '02', 'apr': '04', 'may': '05', 'aug': '08',
    'sep': '09', 'oct': '10', 'dec': '12'
  };

  /**
   * Parse sprint label → { from: "YYYY-MM-DD", to: "YYYY-MM-DD" }
   *
   * @param {string} label - Ex: "S01 02-06/Mar", "S05 30Mar-03/Abr"
   * @returns {{ from: string, to: string, id: string } | null}
   */
  function parseSprint(label) {
    if (!label || typeof label !== 'string') return null;

    // Extract sprint ID (S01, S02, etc.)
    var idMatch = label.match(/^(S\d+)/i);
    var sprintId = idMatch ? idMatch[1].toUpperCase() : null;

    // Remove "SXX " prefix
    var body = label.replace(/^S\d+\s*/i, '').trim();
    // body examples: "02-06/Mar", "30Mar-03/Abr", "27Abr-01/Mai"

    // Split on hyphen to get start and end parts
    // Pattern 1: "02-06/Mar" → ["02", "06/Mar"]
    // Pattern 2: "30Mar-03/Abr" → ["30Mar", "03/Abr"]
    var parts = body.split('-');
    if (parts.length !== 2) return null;

    var startPart = parts[0].trim(); // "02" or "30Mar"
    var endPart = parts[1].trim();   // "06/Mar" or "03/Abr"

    // Parse end part: always "DD/Mmm"
    var endMatch = endPart.match(/^(\d{1,2})\/?([A-Za-z]+)$/);
    if (!endMatch) return null;
    var endDay = endMatch[1].padStart(2, '0');
    var endMonthStr = endMatch[2].toLowerCase();
    var endMonth = MONTH_MAP[endMonthStr];
    if (!endMonth) return null;

    // Parse start part: "DD" (same month as end) or "DDMmm" (different month)
    var startDay, startMonth;
    var startMatch = startPart.match(/^(\d{1,2})([A-Za-z]*)$/);
    if (!startMatch) return null;

    startDay = startMatch[1].padStart(2, '0');
    if (startMatch[2]) {
      // Has month suffix: "30Mar"
      startMonth = MONTH_MAP[startMatch[2].toLowerCase()];
      if (!startMonth) return null;
    } else {
      // No month suffix: same month as end
      startMonth = endMonth;
    }

    return {
      id: sprintId,
      from: YEAR + '-' + startMonth + '-' + startDay,
      to: YEAR + '-' + endMonth + '-' + endDay
    };
  }

  /**
   * Get the last business day of a sprint (typically the Friday).
   * Since sprints are Mon-Fri, the `to` date IS the last business day.
   * But we validate just in case.
   *
   * @param {string} label - Sprint label
   * @returns {string|null} "YYYY-MM-DD" or null
   */
  function lastBusinessDay(label) {
    var sprint = parseSprint(label);
    if (!sprint) return null;
    // Use BusinessDays.previousBusinessDay to handle edge cases
    if (window.BusinessDays) {
      return window.BusinessDays.previousBusinessDay(sprint.to);
    }
    return sprint.to;
  }

  /**
   * Build a map of all sprint labels → parsed dates.
   * Useful for batch operations.
   *
   * @param {string[]} labels - Array of sprint labels
   * @returns {Object} { "S01": { from, to }, "S02": { from, to }, ... }
   */
  function buildSprintMap(labels) {
    var map = {};
    if (!labels || !Array.isArray(labels)) return map;
    labels.forEach(function(label) {
      var parsed = parseSprint(label);
      if (parsed && parsed.id) {
        map[parsed.id] = { from: parsed.from, to: parsed.to };
      }
    });
    return map;
  }

  /**
   * Self-test
   */
  function selfTest() {
    var tests = [
      { input: 'S01 02-06/Mar', expect: { id: 'S01', from: '2026-03-02', to: '2026-03-06' } },
      { input: 'S02 09-13/Mar', expect: { id: 'S02', from: '2026-03-09', to: '2026-03-13' } },
      { input: 'S05 30Mar-03/Abr', expect: { id: 'S05', from: '2026-03-30', to: '2026-04-03' } },
      { input: 'S09 27Abr-01/Mai', expect: { id: 'S09', from: '2026-04-27', to: '2026-05-01' } },
      { input: 'S10 04-08/Mai', expect: { id: 'S10', from: '2026-05-04', to: '2026-05-08' } },
      { input: null, expect: null },
      { input: '', expect: null },
      { input: 'garbage', expect: null }
    ];

    var passed = 0, failed = 0;
    tests.forEach(function(t) {
      var got = parseSprint(t.input);
      var ok = JSON.stringify(got) === JSON.stringify(t.expect);
      if (ok) passed++; else failed++;
      if (!ok) {
        console.log('  FAIL: "' + t.input + '" expected', t.expect, 'got', got);
      }
    });

    console.log('\n=== SprintUtils Self-Test ===');
    console.log('Passed: ' + passed + '/' + tests.length + '  Failed: ' + failed);
    if (failed === 0) console.log('  All tests passed! ✓');
    console.log('');

    return { passed: passed, failed: failed };
  }

  return {
    parseSprint: parseSprint,
    lastBusinessDay: lastBusinessDay,
    buildSprintMap: buildSprintMap,
    selfTest: selfTest
  };

})();

if (typeof window !== 'undefined') {
  window.SprintUtils = SprintUtils;
}
