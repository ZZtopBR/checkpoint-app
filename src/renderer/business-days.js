/**
 * business-days.js — Cálculo de dias úteis (Seg-Sex)
 * 
 * Módulo puro, sem dependências externas.
 * Feriados NÃO excluídos (equipe PJ).
 * Datas no formato "YYYY-MM-DD" (mesmo do Monday.com).
 * 
 * @version 1.0.0
 * @date 2026-03-02
 */

const BusinessDays = (() => {

  // ─── Helpers ───────────────────────────────────────────────

  /**
   * Parse "YYYY-MM-DD" → Date object (midnight local)
   */
  function parseDate(str) {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  /**
   * Date object → "YYYY-MM-DD"
   */
  function formatDate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /**
   * Is date a business day? (Mon=1 … Fri=5)
   */
  function isBusinessDay(date) {
    const dow = date.getDay(); // 0=Sun, 6=Sat
    return dow >= 1 && dow <= 5;
  }

  /**
   * Clone date to avoid mutation
   */
  function cloneDate(date) {
    return new Date(date.getTime());
  }

  // ─── Public API ────────────────────────────────────────────

  /**
   * Next business day on or after the given date.
   * If date is Mon-Fri, returns same date.
   * If Sat, returns next Mon. If Sun, returns next Mon.
   * 
   * @param {string} dateStr - "YYYY-MM-DD"
   * @returns {string} "YYYY-MM-DD"
   */
  function nextBusinessDay(dateStr) {
    const date = parseDate(dateStr);
    while (!isBusinessDay(date)) {
      date.setDate(date.getDate() + 1);
    }
    return formatDate(date);
  }

  /**
   * Previous business day on or before the given date.
   * If date is Mon-Fri, returns same date.
   * If Sat, returns Fri. If Sun, returns Fri.
   * 
   * @param {string} dateStr - "YYYY-MM-DD"
   * @returns {string} "YYYY-MM-DD"
   */
  function previousBusinessDay(dateStr) {
    const date = parseDate(dateStr);
    while (!isBusinessDay(date)) {
      date.setDate(date.getDate() - 1);
    }
    return formatDate(date);
  }

  /**
   * Add N business days to a start date.
   * 
   * Rules:
   * - days < 1 (e.g. 0.5) → treated as 1 (minimum)
   * - Start date adjusted to next business day if on weekend
   * - The start date itself counts as day 1
   *   (e.g. addBusinessDays("2026-03-02", 5) → Mon counts as 1, result = Fri "2026-03-06")
   * 
   * This matches Monday.com's Duration↔Timeline behavior:
   *   Start=Mon, Duration=5 → End=Fri (same week)
   * 
   * @param {string} startStr - "YYYY-MM-DD"
   * @param {number} days - business days to span (minimum 1)
   * @returns {string} "YYYY-MM-DD" end date
   */
  function addBusinessDays(startStr, days) {
    // Minimum 1 day
    const n = Math.max(1, Math.ceil(days));

    const date = parseDate(startStr);

    // Adjust start to business day
    while (!isBusinessDay(date)) {
      date.setDate(date.getDate() + 1);
    }

    // Start date = day 1, so we need (n - 1) more business days
    let remaining = n - 1;
    while (remaining > 0) {
      date.setDate(date.getDate() + 1);
      if (isBusinessDay(date)) {
        remaining--;
      }
    }

    return formatDate(date);
  }

  /**
   * Count business days between two dates (inclusive of both).
   * 
   * E.g. businessDaysBetween("2026-03-02", "2026-03-06") = 5
   *      (Mon, Tue, Wed, Thu, Fri)
   * 
   * @param {string} startStr - "YYYY-MM-DD"
   * @param {string} endStr - "YYYY-MM-DD"
   * @returns {number} count of business days (0 if end < start)
   */
  function businessDaysBetween(startStr, endStr) {
    const start = parseDate(startStr);
    const end = parseDate(endStr);

    if (end < start) return 0;

    let count = 0;
    const current = cloneDate(start);

    while (current <= end) {
      if (isBusinessDay(current)) {
        count++;
      }
      current.setDate(current.getDate() + 1);
    }

    return count;
  }

  /**
   * Get the next calendar day as "YYYY-MM-DD".
   * Used for cascade: dependent starts day after predecessor ends.
   * 
   * @param {string} dateStr - "YYYY-MM-DD"
   * @returns {string} "YYYY-MM-DD" next calendar day
   */
  function nextCalendarDay(dateStr) {
    const date = parseDate(dateStr);
    date.setDate(date.getDate() + 1);
    return formatDate(date);
  }

  /**
   * Get today as "YYYY-MM-DD" (local time).
   */
  function today() {
    return formatDate(new Date());
  }

  // ─── Self-test (call from console) ─────────────────────────

  /**
   * Run validation tests. Returns { passed, failed, results }.
   * Usage: BusinessDays.selfTest()
   */
  function selfTest() {
    const tests = [
      // addBusinessDays
      { fn: () => addBusinessDays("2026-03-02", 5), expect: "2026-03-06", label: "add 5bd Mon→Fri" },
      { fn: () => addBusinessDays("2026-03-06", 2), expect: "2026-03-09", label: "add 2bd Fri→Mon" },
      { fn: () => addBusinessDays("2026-03-02", 7), expect: "2026-03-10", label: "add 7bd Mon→Tue+1wk" },
      { fn: () => addBusinessDays("2026-03-02", 1), expect: "2026-03-02", label: "add 1bd Mon→Mon" },
      { fn: () => addBusinessDays("2026-03-02", 0.5), expect: "2026-03-02", label: "add 0.5bd→ceil to 1" },
      { fn: () => addBusinessDays("2026-03-07", 3), expect: "2026-03-11", label: "add 3bd Sat→starts Mon→Wed" },
      { fn: () => addBusinessDays("2026-03-02", 10), expect: "2026-03-13", label: "add 10bd Mon→Fri+1wk" },
      { fn: () => addBusinessDays("2026-03-02", 8), expect: "2026-03-11", label: "add 8bd Mon→Wed+1wk" },

      // businessDaysBetween
      { fn: () => businessDaysBetween("2026-03-02", "2026-03-06"), expect: 5, label: "5bd Mon-Fri" },
      { fn: () => businessDaysBetween("2026-03-02", "2026-03-13"), expect: 10, label: "10bd 2 weeks" },
      { fn: () => businessDaysBetween("2026-03-06", "2026-03-06"), expect: 1, label: "same day Fri=1" },
      { fn: () => businessDaysBetween("2026-03-07", "2026-03-08"), expect: 0, label: "Sat-Sun=0" },
      { fn: () => businessDaysBetween("2026-03-10", "2026-03-02"), expect: 0, label: "end<start=0" },

      // nextBusinessDay
      { fn: () => nextBusinessDay("2026-03-07"), expect: "2026-03-09", label: "Sat→Mon" },
      { fn: () => nextBusinessDay("2026-03-08"), expect: "2026-03-09", label: "Sun→Mon" },
      { fn: () => nextBusinessDay("2026-03-09"), expect: "2026-03-09", label: "Mon→Mon" },
      { fn: () => nextBusinessDay("2026-03-06"), expect: "2026-03-06", label: "Fri→Fri" },

      // previousBusinessDay
      { fn: () => previousBusinessDay("2026-03-07"), expect: "2026-03-06", label: "Sat→Fri" },
      { fn: () => previousBusinessDay("2026-03-08"), expect: "2026-03-06", label: "Sun→Fri" },
      { fn: () => previousBusinessDay("2026-03-09"), expect: "2026-03-09", label: "Mon→Mon" },

      // nextCalendarDay
      { fn: () => nextCalendarDay("2026-03-06"), expect: "2026-03-07", label: "Fri→Sat" },
      { fn: () => nextCalendarDay("2026-03-31"), expect: "2026-04-01", label: "month boundary" },

      // Cascade-critical: B.1 chain validation
      { fn: () => {
          const kmsEnd = addBusinessDays("2026-03-02", 1);
          const b1Start = nextBusinessDay(nextCalendarDay(kmsEnd));
          const b1End = addBusinessDays(b1Start, 8);
          return b1End;
        }, expect: "2026-03-12", label: "cascade KMS→B.1 end" },

      { fn: () => {
          const b1End = "2026-03-12";
          const b2Start = nextBusinessDay(nextCalendarDay(b1End));
          const b2End = addBusinessDays(b2Start, 10);
          return b2End;
        }, expect: "2026-03-26", label: "cascade B.1→B.2 end" },
    ];

    const results = [];
    let passed = 0;
    let failed = 0;

    for (const t of tests) {
      const got = t.fn();
      const ok = got === t.expect;
      if (ok) passed++; else failed++;
      results.push({
        label: t.label,
        status: ok ? "PASS" : "FAIL",
        expected: t.expect,
        got: got
      });
    }

    console.log(`\n=== BusinessDays Self-Test ===`);
    console.log(`Passed: ${passed}/${tests.length}  Failed: ${failed}`);
    results.filter(r => r.status === "FAIL").forEach(r => {
      console.log(`  FAIL: ${r.label} — expected ${r.expected}, got ${r.got}`);
    });
    if (failed === 0) console.log("  All tests passed! ✓");
    console.log("");

    return { passed, failed, results };
  }

  // ─── Export ────────────────────────────────────────────────

  return {
    addBusinessDays,
    businessDaysBetween,
    nextBusinessDay,
    previousBusinessDay,
    nextCalendarDay,
    today,
    selfTest,
    // Expose internals for testing
    _parseDate: parseDate,
    _formatDate: formatDate,
    _isBusinessDay: isBusinessDay
  };

})();

// Make available globally (Electron renderer context)
if (typeof window !== 'undefined') {
  window.BusinessDays = BusinessDays;
}
