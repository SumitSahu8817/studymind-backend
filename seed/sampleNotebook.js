/**
 * Curated per-user Sample Placement Prep Notebook seed dataset
 * covering Operating Systems, DBMS, and Core CS / Placement Prep.
 * Imported cleanly by sampleNotebookService (never executes DB queries on import).
 */

export const SAMPLE_NOTEBOOK_META = {
  title: 'Core CS & Placement Prep (Sample)',
  description:
    'Pre-loaded study studio on Operating Systems, DBMS, and Core CS Placement Prep — includes indexed notes, cited cheat sheet, flashcards, and a graded sample quiz.',
};

export const SAMPLE_NOTEBOOK_SOURCES = [
  {
    key: 'os',
    title: 'Operating Systems — Deadlocks, Scheduling & Virtual Memory',
    type: 'text',
    text: `Operating Systems Core Placement Prep

1. Deadlock & Coffman Conditions
A deadlock happens if and only if four Coffman conditions hold simultaneously:
- Mutual Exclusion: At least one resource must be held in a non-shareable mode.
- Hold and Wait: A process holds at least one resource while waiting for other resources held by peers.
- No Preemption: Resources cannot be forcibly taken away and must be released voluntarily.
- Circular Wait: A closed cycle of processes exists where each holds a resource needed by the next.

Handling Deadlocks:
- Prevention: Break one Coffman condition (for example, impose a strict linear resource numbering to eliminate Circular Wait).
- Avoidance: Banker's Algorithm simulates allocation and grants requests only when the resulting state remains Safe.
- Detection & Recovery: Check cycles in a Resource Allocation Graph (single instance) or Wait-For Graph, then recover via preemption or rollback.

2. CPU Scheduling & Key Formulas
- Turnaround Time (TAT) = Completion Time - Arrival Time.
- Waiting Time (WT) = Turnaround Time - Burst Time.
- Response Time = First CPU Allocation Time - Arrival Time.
- Shortest Job First (SJF) and preemptive SRTF minimize average waiting time, though long jobs risk starvation (mitigated via Aging).
- Round Robin relies on time quantum q: huge q degrades to FCFS, tiny q causes heavy context-switch overhead.

3. Virtual Memory, Page Replacement & Thrashing
- Effective Access Time: EAT = (1 - p) * ma + p * t_fault, where p is page fault rate and ma is RAM access time.
- Belady's Anomaly: Adding extra physical frames can increase page faults in FIFO, whereas LRU and Optimal are stack algorithms immune to Belady's Anomaly.
- Thrashing occurs when a system spends more time swapping pages than running CPU instructions; mitigated using the Working Set Model or Page-Fault Frequency control.`,
  },
  {
    key: 'dbms',
    title: 'DBMS — ACID, Normalization & B+ Tree Indexing',
    type: 'text',
    text: `Database Management Systems Placement Prep

1. ACID Properties & Recovery
- Atomicity: Transactions execute all-or-nothing, backed by Undo and Redo logs.
- Consistency: Preserves all schema integrity constraints from one valid state to the next.
- Isolation: Concurrent schedules must produce effects equivalent to a serial schedule (Serializable isolation prevents Dirty Read, Non-Repeatable Read, and Phantom Read).
- Durability: Committed writes survive crashes using Write-Ahead Logging (WAL), flushing log records to stable disk before data pages.

2. Functional Dependencies & Normal Forms (1NF to BCNF)
- 1NF: Every column stores atomic values with no repeating groups.
- 2NF: In 1NF and zero partial dependencies (no non-prime attribute depends on only a proper subset of a candidate key).
- 3NF: In 2NF and no transitive dependency of non-prime attributes on candidate keys. Formally, for every non-trivial FD X -> Y, either X is a superkey OR Y is a prime attribute.
- BCNF (Boyce-Codd Normal Form): Stronger than 3NF; for every non-trivial FD X -> Y, X MUST be a superkey. Always allows a lossless-join decomposition, though dependency preservation is guaranteed by 3NF rather than always by BCNF.

3. B+ Tree Indexing
- B+ Trees keep data/record pointers strictly inside leaf nodes while internal nodes hold routing keys only, yielding much higher branching fan-out and shallower tree height.
- Leaf nodes are connected via a doubly linked list, enabling fast sequential range queries (such as WHERE score BETWEEN 70 AND 95).
- Search, insertion, and deletion in an order-m B+ Tree of N keys run in O(log_m N) I/O time.`,
  },
  {
    key: 'corecs',
    title: 'Core CS & Placement Prep — Networks, Complexity & System Design',
    type: 'text',
    text: `Core Computer Science & Placement Interview Prep

1. Asymptotic Analysis & Data Structures
- Master Theorem for T(n) = aT(n/b) + f(n) (a >= 1, b > 1): compares f(n) against watershed function n^(log_b a).
- Hash Table average lookup/insert/delete is O(1) when load factor alpha = n/m stays bounded; worst-case degrades to O(n) on collisions.
- Build-Heap (bottom-up heapify) runs in linear O(n) time, whereas n successive heap insertions take O(n log n).
- Dijkstra runs in O((V + E) log V) with non-negative weights; Bellman-Ford handles negative edge weights and detects negative cycles in O(V * E).

2. Computer Networks Essentials
- TCP uses a 3-way handshake (SYN -> SYN-ACK -> ACK) for reliable ordered delivery with congestion control (AIMD, Slow Start), whereas UDP is connectionless with minimal header overhead.
- HTTP/HTTPS runs at the Application Layer over TCP/TLS; DNS resolves domain names primarily over UDP port 53 (falling back to TCP for large responses/zone transfers).
- ARP maps IPv4 addresses to MAC hardware addresses inside a local broadcast subnet.

3. Caching & Rate Limiting Basics
- LRU Cache combines a doubly linked list and a hash map to achieve O(1) get and O(1) put eviction.
- Token Bucket rate limiting allows controlled bursts up to bucket capacity while enforcing a steady long-term refill rate.`,
  },
];

/**
 * Resolves exact chunkId from persisted chunks based on sourceKey + keyword hint.
 */
function findChunkRef(chunksByKey, sourceKey, matchPhrase) {
  const list = chunksByKey.get(sourceKey) || [];
  if (list.length === 0) return { chunkId: '', citation: 'Sample Notes • Pasted Note' };

  const needle = String(matchPhrase || '').toLowerCase();
  const matched =
    list.find((c) => c.text.toLowerCase().includes(needle)) ||
    list[0];

  return {
    chunkId: matched._id.toString(),
    citation: `${matched.sourceTitle} • ${matched.citationLabel}`,
  };
}

export function buildSampleCheatSheet(chunksByKey) {
  const osDeadlock = findChunkRef(chunksByKey, 'os', 'Coffman');
  const osScheduling = findChunkRef(chunksByKey, 'os', 'Turnaround Time');
  const osMemory = findChunkRef(chunksByKey, 'os', 'Effective Access Time');
  const dbmsAcid = findChunkRef(chunksByKey, 'dbms', 'Write-Ahead Logging');
  const dbmsNorm = findChunkRef(chunksByKey, 'dbms', 'BCNF');
  const dbmsBplus = findChunkRef(chunksByKey, 'dbms', 'doubly linked list');
  const csMaster = findChunkRef(chunksByKey, 'corecs', 'Master Theorem');
  const csGraph = findChunkRef(chunksByKey, 'corecs', 'Dijkstra');

  return {
    formulas: [
      {
        title: 'Turnaround & Waiting Time',
        formula: 'TAT = CT - AT,\\quad WT = TAT - BT',
        description: 'CPU scheduling timing equations where CT = Completion Time, AT = Arrival Time, BT = Burst Time.',
        citation: osScheduling.citation,
        chunkId: osScheduling.chunkId,
      },
      {
        title: 'Effective Access Time (Virtual Memory)',
        formula: 'EAT = (1 - p)\\cdot ma + p\\cdot t_{\\text{fault}}',
        description: 'Expected memory lookup latency given page-fault probability p and RAM access latency ma.',
        citation: osMemory.citation,
        chunkId: osMemory.chunkId,
      },
      {
        title: 'Master Theorem Recurrence',
        formula: 'T(n) = aT\\left(\\frac{n}{b}\\right) + f(n)',
        description: 'Compare f(n) against n^(log_b a) for divide-and-conquer recurrences (a >= 1, b > 1).',
        citation: csMaster.citation,
        chunkId: csMaster.chunkId,
      },
      {
        title: 'B+ Tree Operation Complexity',
        formula: 'O(\\log_m N)',
        description: 'Search, insert, and delete time in a balanced order-m B+ Tree with N keys.',
        citation: dbmsBplus.citation,
        chunkId: dbmsBplus.chunkId,
      },
    ],
    definitions: [
      {
        term: 'Coffman Deadlock Conditions',
        definition:
          'Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait — all four must hold simultaneously for deadlock.',
        citation: osDeadlock.citation,
        chunkId: osDeadlock.chunkId,
      },
      {
        term: 'Boyce-Codd Normal Form (BCNF)',
        definition:
          'Every non-trivial functional dependency X -> Y has a superkey on the left-hand side X.',
        citation: dbmsNorm.citation,
        chunkId: dbmsNorm.chunkId,
      },
      {
        term: 'Write-Ahead Logging (WAL)',
        definition:
          'Guarantees ACID Durability by flushing transaction logs to persistent storage before data pages are overwritten.',
        citation: dbmsAcid.citation,
        chunkId: dbmsAcid.chunkId,
      },
      {
        term: 'LRU Cache (O(1) Operations)',
        definition:
          'Pairs a hash map with a doubly linked list so both key lookup and recency eviction run in O(1) time.',
        citation: csGraph.citation,
        chunkId: csGraph.chunkId,
      },
    ],
    highYieldPoints: [
      {
        point:
          '3NF guarantees both lossless join and dependency preservation, whereas BCNF always achieves lossless join but may sacrifice dependency preservation.',
        citation: dbmsNorm.citation,
        chunkId: dbmsNorm.chunkId,
      },
      {
        point:
          "FIFO replacement suffers from Belady's Anomaly (more frames can yield more faults), while stack algorithms LRU and Optimal do not.",
        citation: osMemory.citation,
        chunkId: osMemory.chunkId,
      },
      {
        point:
          'B+ Trees store record pointers only at leaf nodes and chain leaves together, giving higher fan-out and fast range scans.',
        citation: dbmsBplus.citation,
        chunkId: dbmsBplus.chunkId,
      },
      {
        point:
          'Bottom-up Build-Heap takes linear O(n) time, whereas n individual insertions take O(n log n).',
        citation: csMaster.citation,
        chunkId: csMaster.chunkId,
      },
    ],
  };
}

export function buildSampleFlashcards(chunksByKey) {
  const osDeadlock = findChunkRef(chunksByKey, 'os', 'Coffman');
  const osMemory = findChunkRef(chunksByKey, 'os', 'Belady');
  const dbmsNorm = findChunkRef(chunksByKey, 'dbms', 'BCNF');
  const dbmsBplus = findChunkRef(chunksByKey, 'dbms', 'branching fan-out');
  const csHeap = findChunkRef(chunksByKey, 'corecs', 'Build-Heap');
  const csTcp = findChunkRef(chunksByKey, 'corecs', '3-way handshake');

  return [
    {
      front: 'Which 4 Coffman conditions must hold simultaneously for a deadlock?',
      back: 'Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait.',
      citation: osDeadlock.citation,
      chunkId: osDeadlock.chunkId,
    },
    {
      front: 'How do 3NF and BCNF differ on dependency preservation and X -> Y?',
      back: '3NF allows Y to be prime if X is not a superkey and always guarantees dependency preservation; BCNF strictly requires X to be a superkey and always allows lossless join.',
      citation: dbmsNorm.citation,
      chunkId: dbmsNorm.chunkId,
    },
    {
      front: 'Why do databases favor B+ Trees over standard B-Trees for range queries?',
      back: 'Internal nodes store only routing keys (maximizing fan-out), while leaf nodes hold data pointers and link sequentially in a doubly linked list.',
      citation: dbmsBplus.citation,
      chunkId: dbmsBplus.chunkId,
    },
    {
      front: 'Which page replacement policy is vulnerable to Belady’s Anomaly?',
      back: 'FIFO. Stack algorithms like LRU and Optimal are immune to Belady’s Anomaly.',
      citation: osMemory.citation,
      chunkId: osMemory.chunkId,
    },
    {
      front: 'What is the time complexity of bottom-up Build-Heap vs. Dijkstra with negative weights?',
      back: 'Build-Heap runs in O(n). Dijkstra fails with negative edge weights — Bellman-Ford handles them in O(V * E).',
      citation: csHeap.citation,
      chunkId: csHeap.chunkId,
    },
    {
      front: 'What data structures combine to build an O(1) LRU Cache?',
      back: 'A Hash Map for O(1) key lookup plus a Doubly Linked List for O(1) recency promotion and eviction (used alongside TCP 3-way handshake SYN -> SYN-ACK -> ACK in core CS notes).',
      citation: csTcp.citation,
      chunkId: csTcp.chunkId,
    },
  ];
}

export function buildSampleQuizAttempt(chunksByKey) {
  const osDeadlock = findChunkRef(chunksByKey, 'os', 'Banker');
  const dbmsNorm = findChunkRef(chunksByKey, 'dbms', 'BCNF');
  const dbmsBplus = findChunkRef(chunksByKey, 'dbms', 'doubly linked list');
  const csCache = findChunkRef(chunksByKey, 'corecs', 'LRU Cache');

  const questions = [
    {
      question: "Which technique prevents deadlock by checking if allocating a request leaves the system in a safe state?",
      options: [
        'Strict Round Robin quantum reduction',
        "Banker's Algorithm",
        'FIFO page replacement',
        'Write-Ahead Logging',
      ],
      correctIndex: 1,
      topic: 'Deadlock Avoidance',
      citation: osDeadlock.citation,
      chunkId: osDeadlock.chunkId,
      explanation:
        "Banker's Algorithm handles deadlock avoidance by simulating resource allocation and granting a request only when the resulting state stays Safe.",
      wrongOptionReasons: [
        'Round Robin time quantum controls CPU scheduling fairness/overhead, not resource deadlocks.',
        'Correct answer.',
        'FIFO is a virtual memory page replacement policy, unrelated to deadlock avoidance.',
        'Write-Ahead Logging (WAL) guarantees database ACID durability rather than OS deadlock safety.',
      ],
    },
    {
      question: 'Which statement accurately contrasts 3NF and BCNF?',
      options: [
        'BCNF always guarantees both lossless join and dependency preservation',
        '3NF forbids transitive dependencies only on non-atomic columns',
        '3NF guarantees dependency preservation, while BCNF requires every non-trivial FD X -> Y to have a superkey X',
        'BCNF allows a prime attribute on the RHS when X is not a superkey',
      ],
      correctIndex: 2,
      topic: 'DBMS Normalization',
      citation: dbmsNorm.citation,
      chunkId: dbmsNorm.chunkId,
      explanation:
        '3NF ensures both lossless join and dependency preservation (allowing Y to be prime), whereas BCNF strictly requires X to be a superkey for every non-trivial FD X -> Y.',
      wrongOptionReasons: [
        'BCNF guarantees lossless join, not always dependency preservation across every schema.',
        'Atomic values are a 1NF rule; 3NF prevents transitive dependency of non-prime attributes on candidate keys.',
        'Correct answer.',
        'Allowing prime Y when X is not a superkey describes 3NF, not BCNF.',
      ],
    },
    {
      question: 'Why are B+ Trees especially fast for SQL range queries like BETWEEN 70 AND 95?',
      options: [
        'Internal nodes store complete tuple payloads at the root',
        'All leaf nodes hold pointers and are linked in a doubly linked list',
        'Hashing inside every internal node eliminates tree traversal',
        'Search complexity improves to constant O(1) worst-case time',
      ],
      correctIndex: 1,
      topic: 'B+ Tree Indexing',
      citation: dbmsBplus.citation,
      chunkId: dbmsBplus.chunkId,
      explanation:
        'Because leaf nodes store data pointers and are chained together via a doubly linked list, range scans simply walk consecutive leaves after finding the start key.',
      wrongOptionReasons: [
        'Internal nodes store routing keys only so branching fan-out remains high and height stays small.',
        'Correct answer.',
        'B+ Trees are comparison-based balanced trees, not hash buckets.',
        'B+ Tree operations run in O(log_m N), not O(1).',
      ],
    },
    {
      question: 'Which pair of structures achieves O(1) get and O(1) put eviction in an LRU Cache?',
      options: [
        'Binary Heap + Stack',
        'Hash Map + Doubly Linked List',
        'B+ Tree + Priority Queue',
        'Singly Linked List + Circular Buffer',
      ],
      correctIndex: 1,
      topic: 'Core CS Design & Caching',
      citation: csCache.citation,
      chunkId: csCache.chunkId,
      explanation:
        'A hash map enables O(1) key lookup while a doubly linked list allows O(1) node promotion and tail eviction.',
      wrongOptionReasons: [
        'Binary heaps give O(log n) updates and cannot look up arbitrary keys in O(1).',
        'Correct answer.',
        'B+ Trees and priority queues incur O(log n) traversal latency.',
        'A singly linked list cannot detach an arbitrary middle node in O(1) without its predecessor.',
      ],
    },
  ];

  return {
    mode: 'general',
    questions,
    answers: [1, 2, 1, 1],
    score: 4,
    totalQuestions: 4,
    wrongTopics: [],
  };
}
