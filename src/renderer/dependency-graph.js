/**
 * dependency-graph.js — Grafo de dependências entre cards
 * 
 * Módulo puro, sem dependências externas.
 * Constrói grafo direcionado a partir do campo "predecessors" dos cards.
 * Usado pela cascade-engine para propagar mudanças de datas.
 * 
 * @version 1.0.0
 * @date 2026-03-02
 */

const DependencyGraph = (() => {

  // ─── Core ──────────────────────────────────────────────────

  /**
   * Build directed graph from cards array.
   * 
   * Each card must have:
   *   - id: string (Monday item ID)
   *   - predecessors: string|null (comma-separated Monday IDs, or null/empty)
   * 
   * @param {Array} cards - Array of card objects with id and predecessors
   * @returns {Object} {
   *   adjacency:  { cardId: [dependentIds...] }  — who depends on me
   *   reverse:    { cardId: [predecessorIds...] } — who I depend on
   *   roots:      [cardIds...] — cards with no predecessors
   *   leaves:     [cardIds...] — cards with no dependents
   *   cardMap:    { cardId: cardObject }  — quick lookup
   * }
   */
  function buildGraph(cards) {
    const adjacency = {};  // cardId → [cards that depend on me]
    const reverse = {};    // cardId → [cards I depend on]
    const cardMap = {};

    // Initialize all nodes
    for (const card of cards) {
      const id = String(card.id);
      adjacency[id] = [];
      reverse[id] = [];
      cardMap[id] = card;
    }

    // Build edges from predecessors
    for (const card of cards) {
      const id = String(card.id);
      const preds = parsePredecessors(card.predecessors);

      for (const predId of preds) {
        // Only add edge if predecessor exists in our card set
        if (adjacency[predId] !== undefined) {
          adjacency[predId].push(id);   // predId → id (I depend on pred)
          reverse[id].push(predId);      // id ← predId
        }
      }
    }

    // Identify roots (no predecessors) and leaves (no dependents)
    const roots = [];
    const leaves = [];

    for (const id of Object.keys(adjacency)) {
      if (reverse[id].length === 0) roots.push(id);
      if (adjacency[id].length === 0) leaves.push(id);
    }

    return { adjacency, reverse, roots, leaves, cardMap };
  }

  /**
   * Parse predecessors string into array of IDs.
   * 
   * @param {string|null} predecessors - "id1,id2,id3" or null/empty
   * @returns {string[]} array of predecessor IDs
   */
  function parsePredecessors(predecessors) {
    if (!predecessors || typeof predecessors !== 'string') return [];
    return predecessors
      .split(',')
      .map(s => s.trim())
      .filter(s => s.length > 0);
  }

  // ─── Traversal ─────────────────────────────────────────────

  /**
   * Get all downstream cards affected by a change in cardId.
   * Returns topologically sorted array (BFS order).
   * 
   * @param {Object} graph - from buildGraph()
   * @param {string} cardId - starting card ID
   * @returns {string[]} ordered array of downstream card IDs (excludes cardId itself)
   */
  function getDownstream(graph, cardId) {
    const visited = new Set();
    const result = [];
    const queue = [String(cardId)];

    visited.add(String(cardId));

    while (queue.length > 0) {
      const current = queue.shift();
      const dependents = graph.adjacency[current] || [];

      for (const depId of dependents) {
        if (!visited.has(depId)) {
          visited.add(depId);
          result.push(depId);
          queue.push(depId);
        }
      }
    }

    return result;
  }

  /**
   * Get all upstream cards (predecessors recursively) for a cardId.
   * 
   * @param {Object} graph - from buildGraph()
   * @param {string} cardId - starting card ID
   * @returns {string[]} array of upstream card IDs (excludes cardId itself)
   */
  function getUpstream(graph, cardId) {
    const visited = new Set();
    const result = [];
    const queue = [String(cardId)];

    visited.add(String(cardId));

    while (queue.length > 0) {
      const current = queue.shift();
      const preds = graph.reverse[current] || [];

      for (const predId of preds) {
        if (!visited.has(predId)) {
          visited.add(predId);
          result.push(predId);
          queue.push(predId);
        }
      }
    }

    return result;
  }

  /**
   * Topological sort of all cards in the graph.
   * Returns cards in dependency order (predecessors first).
   * Used by cascade to process in correct order.
   * 
   * @param {Object} graph - from buildGraph()
   * @returns {string[]} topologically sorted card IDs
   */
  function topologicalSort(graph) {
    const inDegree = {};
    const allIds = Object.keys(graph.adjacency);

    // Calculate in-degree for each node
    for (const id of allIds) {
      inDegree[id] = graph.reverse[id].length;
    }

    // Start with roots (in-degree 0)
    const queue = allIds.filter(id => inDegree[id] === 0);
    const sorted = [];

    while (queue.length > 0) {
      const current = queue.shift();
      sorted.push(current);

      for (const depId of graph.adjacency[current]) {
        inDegree[depId]--;
        if (inDegree[depId] === 0) {
          queue.push(depId);
        }
      }
    }

    // If sorted doesn't contain all nodes, there's a cycle
    if (sorted.length !== allIds.length) {
      return null; // Cycle detected
    }

    return sorted;
  }

  // ─── Analysis ──────────────────────────────────────────────

  /**
   * Detect if graph has a cycle.
   * 
   * @param {Object} graph - from buildGraph()
   * @returns {null|string[]} null if no cycle, or array of card IDs in the cycle
   */
  function detectCycle(graph) {
    const WHITE = 0, GRAY = 1, BLACK = 2;
    const color = {};
    const parent = {};
    const allIds = Object.keys(graph.adjacency);

    for (const id of allIds) {
      color[id] = WHITE;
      parent[id] = null;
    }

    for (const id of allIds) {
      if (color[id] === WHITE) {
        const cycle = dfsVisit(graph, id, color, parent);
        if (cycle) return cycle;
      }
    }

    return null;
  }

  function dfsVisit(graph, nodeId, color, parent) {
    color[nodeId] = 1; // GRAY

    for (const depId of graph.adjacency[nodeId]) {
      if (color[depId] === 1) { // GRAY — back edge = cycle
        // Reconstruct cycle
        const cycle = [depId, nodeId];
        let current = nodeId;
        while (current !== depId && parent[current] !== null) {
          current = parent[current];
          cycle.push(current);
        }
        return cycle.reverse();
      }
      if (color[depId] === 0) { // WHITE
        parent[depId] = nodeId;
        const cycle = dfsVisit(graph, depId, color, parent);
        if (cycle) return cycle;
      }
    }

    color[nodeId] = 2; // BLACK
    return null;
  }

  /**
   * Find the critical path (longest chain by duration).
   * Requires cards to have a `dias` property.
   * 
   * @param {Object} graph - from buildGraph()
   * @returns {Object} { path: [cardIds...], totalDays: number }
   */
  function getCriticalPath(graph) {
    const sorted = topologicalSort(graph);
    if (!sorted) return { path: [], totalDays: 0, error: "Cycle detected" };

    const dist = {};    // longest distance to each node
    const prev = {};    // predecessor on longest path

    for (const id of sorted) {
      const card = graph.cardMap[id];
      const dias = parseFloat(card.dias) || 0;
      dist[id] = dias;
      prev[id] = null;
    }

    // Process in topological order
    for (const id of sorted) {
      const card = graph.cardMap[id];
      const dias = parseFloat(card.dias) || 0;

      for (const depId of graph.adjacency[id]) {
        const depCard = graph.cardMap[depId];
        const depDias = parseFloat(depCard.dias) || 0;
        const newDist = dist[id] + depDias;

        if (newDist > dist[depId]) {
          dist[depId] = newDist;
          prev[depId] = id;
        }
      }
    }

    // Find node with maximum distance
    let maxId = sorted[0];
    let maxDist = dist[sorted[0]] || 0;

    for (const id of sorted) {
      if (dist[id] > maxDist) {
        maxDist = dist[id];
        maxId = id;
      }
    }

    // Backtrack to build path
    const path = [];
    let current = maxId;
    while (current !== null) {
      path.unshift(current);
      current = prev[current];
    }

    return { path, totalDays: maxDist };
  }

  /**
   * Get summary statistics for the graph.
   * 
   * @param {Object} graph - from buildGraph()
   * @returns {Object} { totalCards, roots, leaves, withPredecessors, maxDepth, chains }
   */
  function getStats(graph) {
    const allIds = Object.keys(graph.adjacency);

    // Find all independent chains
    const visited = new Set();
    const chains = [];

    for (const rootId of graph.roots) {
      if (!visited.has(rootId)) {
        const chain = [rootId, ...getDownstream(graph, rootId)];
        chain.forEach(id => visited.add(id));
        if (chain.length > 1) {
          chains.push(chain);
        }
      }
    }

    return {
      totalCards: allIds.length,
      roots: graph.roots.length,
      leaves: graph.leaves.length,
      withPredecessors: allIds.filter(id => graph.reverse[id].length > 0).length,
      withDependents: allIds.filter(id => graph.adjacency[id].length > 0).length,
      chains: chains.length,
      longestChain: chains.reduce((max, c) => Math.max(max, c.length), 0)
    };
  }

  // ─── Self-test ─────────────────────────────────────────────

  /**
   * Run validation tests. Returns { passed, failed, results }.
   * Usage: DependencyGraph.selfTest()
   */
  function selfTest() {
    // Build test graph matching our real board structure:
    // KMS → B.1 → B.2 → B.6
    // Redis ─┐
    //        ├→ C.2 Feed IA
    // OpenSearch ─┤
    // HPA ────────┘
    // C.7 → C.14 → C.11 (C.11 also depends on C.7)
    const testCards = [
      { id: "KMS",        predecessors: null,                dias: 1  },
      { id: "B1",         predecessors: "KMS",               dias: 8  },
      { id: "B2",         predecessors: "B1",                dias: 10 },
      { id: "B6",         predecessors: "B2",                dias: 4  },
      { id: "Redis",      predecessors: null,                dias: 2  },
      { id: "OpenSearch", predecessors: null,                dias: 3  },
      { id: "HPA",        predecessors: null,                dias: 1  },
      { id: "C2FeedIA",   predecessors: "Redis,OpenSearch,HPA", dias: 5 },
      { id: "C7",         predecessors: null,                dias: 4  },
      { id: "C14",        predecessors: "C7",                dias: 3  },
      { id: "C11",        predecessors: "C7,C14",            dias: 7  },
      { id: "Standalone", predecessors: null,                dias: 5  },
    ];

    const graph = buildGraph(testCards);

    const tests = [
      // Graph structure
      { fn: () => graph.roots.length, expect: 6, label: "6 roots (KMS,Redis,OS,HPA,C7,Standalone)" },
      { fn: () => graph.leaves.length, expect: 4, label: "4 leaves (B6,C2FeedIA,C11,Standalone)" },
      { fn: () => graph.adjacency["KMS"].length, expect: 1, label: "KMS has 1 dependent (B1)" },
      { fn: () => graph.adjacency["KMS"][0], expect: "B1", label: "KMS → B1" },
      { fn: () => graph.reverse["B1"][0], expect: "KMS", label: "B1 ← KMS" },
      { fn: () => graph.reverse["C2FeedIA"].sort().join(","), expect: "HPA,OpenSearch,Redis", label: "C2FeedIA has 3 predecessors" },
      { fn: () => graph.reverse["C11"].sort().join(","), expect: "C14,C7", label: "C11 has 2 predecessors (C7,C14)" },

      // Downstream
      { fn: () => getDownstream(graph, "KMS").join(","), expect: "B1,B2,B6", label: "downstream KMS = B1,B2,B6" },
      { fn: () => getDownstream(graph, "B2").join(","), expect: "B6", label: "downstream B2 = B6" },
      { fn: () => getDownstream(graph, "B6").length, expect: 0, label: "downstream B6 = empty (leaf)" },
      { fn: () => getDownstream(graph, "C7").sort().join(","), expect: "C11,C14", label: "downstream C7 = C14,C11" },
      { fn: () => getDownstream(graph, "Redis").join(","), expect: "C2FeedIA", label: "downstream Redis = C2FeedIA" },
      { fn: () => getDownstream(graph, "Standalone").length, expect: 0, label: "standalone has no downstream" },

      // Upstream
      { fn: () => getUpstream(graph, "B6").sort().join(","), expect: "B1,B2,KMS", label: "upstream B6 = KMS,B1,B2" },
      { fn: () => getUpstream(graph, "C11").sort().join(","), expect: "C14,C7", label: "upstream C11 = C7,C14" },

      // Topological sort
      { fn: () => {
          const sorted = topologicalSort(graph);
          const kmsIdx = sorted.indexOf("KMS");
          const b1Idx = sorted.indexOf("B1");
          const b2Idx = sorted.indexOf("B2");
          return kmsIdx < b1Idx && b1Idx < b2Idx;
        }, expect: true, label: "topo sort: KMS before B1 before B2" },
      { fn: () => {
          const sorted = topologicalSort(graph);
          const c7Idx = sorted.indexOf("C7");
          const c14Idx = sorted.indexOf("C14");
          const c11Idx = sorted.indexOf("C11");
          return c7Idx < c14Idx && c14Idx < c11Idx;
        }, expect: true, label: "topo sort: C7 before C14 before C11" },

      // Cycle detection
      { fn: () => detectCycle(graph), expect: null, label: "no cycle in test graph" },

      // Critical path
      { fn: () => {
          const cp = getCriticalPath(graph);
          return cp.path.join(",");
        }, expect: "KMS,B1,B2,B6", label: "critical path = KMS→B1→B2→B6" },
      { fn: () => getCriticalPath(graph).totalDays, expect: 23, label: "critical path = 23 days" },

      // Stats
      { fn: () => getStats(graph).totalCards, expect: 12, label: "12 total cards" },
      { fn: () => getStats(graph).withPredecessors, expect: 6, label: "6 cards with predecessors" },

      // Edge cases
      { fn: () => buildGraph([]).roots.length, expect: 0, label: "empty graph = 0 roots" },
      { fn: () => {
          // Card referencing non-existent predecessor
          const g = buildGraph([{ id: "X", predecessors: "GHOST", dias: 1 }]);
          return g.roots.length;
        }, expect: 1, label: "ghost predecessor ignored, card is root" },
      { fn: () => parsePredecessors(null).length, expect: 0, label: "null predecessors = empty" },
      { fn: () => parsePredecessors("").length, expect: 0, label: "empty string = empty" },
      { fn: () => parsePredecessors("A, B , C").join(","), expect: "A,B,C", label: "trims spaces" },
    ];

    const results = [];
    let passed = 0;
    let failed = 0;

    for (const t of tests) {
      let got;
      try {
        got = t.fn();
      } catch (e) {
        got = `ERROR: ${e.message}`;
      }
      const ok = JSON.stringify(got) === JSON.stringify(t.expect);
      if (ok) passed++; else failed++;
      results.push({
        label: t.label,
        status: ok ? "PASS" : "FAIL",
        expected: t.expect,
        got: got
      });
    }

    console.log(`\n=== DependencyGraph Self-Test ===`);
    console.log(`Passed: ${passed}/${tests.length}  Failed: ${failed}`);
    results.filter(r => r.status === "FAIL").forEach(r => {
      console.log(`  FAIL: ${r.label} — expected ${JSON.stringify(r.expected)}, got ${JSON.stringify(r.got)}`);
    });
    if (failed === 0) console.log("  All tests passed! ✓");
    console.log("");

    return { passed, failed, results };
  }

  // ─── Project Summary (Critical Path Counter) ─────────────

  /**
   * Calculate critical path considering Done cards as 0 days remaining.
   * Same algorithm as getCriticalPath but uses effective dias:
   *   - Done cards: 0 (already completed, no remaining work)
   *   - Other cards: original dias value
   *
   * @param {Object} graph - from buildGraph()
   * @returns {Object} { path: [cardIds...], totalDays: number }
   */
  function getRemainingCriticalPath(graph) {
    const sorted = topologicalSort(graph);
    if (!sorted) return { path: [], totalDays: 0, error: "Cycle detected" };

    const dist = {};
    const prev = {};

    for (const id of sorted) {
      const card = graph.cardMap[id];
      const isDone = card.status && card.status.toLowerCase() === 'done';
      const dias = isDone ? 0 : (parseFloat(card.dias) || 0);
      dist[id] = dias;
      prev[id] = null;
    }

    for (const id of sorted) {
      for (const depId of graph.adjacency[id]) {
        const depCard = graph.cardMap[depId];
        const depIsDone = depCard.status && depCard.status.toLowerCase() === 'done';
        const depDias = depIsDone ? 0 : (parseFloat(depCard.dias) || 0);
        const newDist = dist[id] + depDias;

        if (newDist > dist[depId]) {
          dist[depId] = newDist;
          prev[depId] = id;
        }
      }
    }

    let maxId = sorted[0];
    let maxDist = dist[sorted[0]] || 0;
    for (const id of sorted) {
      if (dist[id] > maxDist) {
        maxDist = dist[id];
        maxId = id;
      }
    }

    const path = [];
    let current = maxId;
    while (current !== null) {
      path.unshift(current);
      current = prev[current];
    }

    return { path, totalDays: maxDist };
  }

  /**
   * Full project summary for the Critical Path Counter.
   * Requires cards to have: id, dias, status, predecessores.
   *
   * @param {Array} cards - raw cards array (with predecessores in Portuguese)
   * @returns {Object} {
   *   totalCriticalDays:     number,  // critical path total (all cards)
   *   remainingCriticalDays: number,  // critical path remaining (Done=0)
   *   totalCards:            number,
   *   doneCards:             number,
   *   totalBruteDays:        number,  // sum of all dias (no parallelism)
   *   remainingBruteDays:    number,  // sum of non-Done dias
   *   hasDependencies:       boolean, // at least one card has predecessors
   *   hasCycle:              boolean,
   *   criticalPath:          string[],// card IDs on critical path
   *   remainingPath:         string[],// card IDs on remaining critical path
   *   estimatedEnd:          string|null // YYYY-MM-DD (business days from today)
   * }
   */
  function getProjectSummary(cards) {
    if (!cards || cards.length === 0) {
      return {
        totalCriticalDays: 0, remainingCriticalDays: 0,
        totalCards: 0, doneCards: 0,
        totalBruteDays: 0, remainingBruteDays: 0,
        hasDependencies: false, hasCycle: false,
        criticalPath: [], remainingPath: [],
        estimatedEnd: null
      };
    }

    // Map predecessores (PT) → predecessors (EN) for DG
    const graphCards = cards.map(c => ({
      ...c,
      id: String(c.id),
      predecessors: c.predecessores || c.predecessors || null
    }));

    const graph = buildGraph(graphCards);
    const cycle = detectCycle(graph);

    // Brute sums
    let totalBrute = 0, remainingBrute = 0, doneCount = 0;
    for (const card of graphCards) {
      const dias = parseFloat(card.dias) || 0;
      totalBrute += dias;
      const isDone = card.status && card.status.toLowerCase() === 'done';
      if (isDone) {
        doneCount++;
      } else {
        remainingBrute += dias;
      }
    }

    const hasDeps = graphCards.some(c => c.predecessors && c.predecessors.length > 0);

    if (cycle) {
      // Fallback: brute sums, no critical path
      return {
        totalCriticalDays: totalBrute,
        remainingCriticalDays: remainingBrute,
        totalCards: graphCards.length,
        doneCards: doneCount,
        totalBruteDays: totalBrute,
        remainingBruteDays: remainingBrute,
        hasDependencies: hasDeps,
        hasCycle: true,
        criticalPath: [],
        remainingPath: [],
        estimatedEnd: null
      };
    }

    const cpTotal = getCriticalPath(graph);
    const cpRemaining = getRemainingCriticalPath(graph);

    // Estimated end date
    let estimatedEnd = null;
    if (cpRemaining.totalDays > 0 && typeof window !== 'undefined' && window.BusinessDays) {
      estimatedEnd = window.BusinessDays.addBusinessDays(
        window.BusinessDays.today(),
        cpRemaining.totalDays
      );
    }

    return {
      totalCriticalDays: cpTotal.totalDays,
      remainingCriticalDays: cpRemaining.totalDays,
      totalCards: graphCards.length,
      doneCards: doneCount,
      totalBruteDays: totalBrute,
      remainingBruteDays: remainingBrute,
      hasDependencies: hasDeps,
      hasCycle: false,
      criticalPath: cpTotal.path,
      remainingPath: cpRemaining.path,
      estimatedEnd: estimatedEnd
    };
  }

  // ─── Export ────────────────────────────────────────────────

  return {
    buildGraph,
    parsePredecessors,
    getDownstream,
    getUpstream,
    topologicalSort,
    detectCycle,
    getCriticalPath,
    getRemainingCriticalPath,
    getProjectSummary,
    getStats,
    selfTest
  };

})();

// Make available globally (Electron renderer context)
if (typeof window !== 'undefined') {
  window.DependencyGraph = DependencyGraph;
}
