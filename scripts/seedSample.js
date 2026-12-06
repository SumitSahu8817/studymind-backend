import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { User } from '../src/models/User.js';
import { Notebook } from '../src/models/Notebook.js';
import { Source } from '../src/models/Source.js';
import { Chunk } from '../src/models/Chunk.js';
import { CheatSheet } from '../src/models/CheatSheet.js';
import { FlashcardSet } from '../src/models/FlashcardSet.js';
import { chunkPlainText } from '../src/utils/chunker.js';
import { embedDocuments } from '../src/services/embeddingService.js';
import { logger } from '../src/utils/logger.js';

const DEMO_USER_EMAIL = 'demo@studymind.internal';

const SAMPLE_SOURCES = [
  {
    title: 'Operating Systems — Deadlocks & CPU Scheduling',
    type: 'text',
    text: `Operating Systems Core Placement Notes

1. Deadlock Conditions (Coffman Conditions)
A deadlock can occur if and only if all four conditions hold simultaneously:
- Mutual Exclusion: At least one resource must be held in a non-shareable mode.
- Hold and Wait: A process is holding at least one resource and waiting for additional resources held by other processes.
- No Preemption: Resources cannot be forcibly taken away; they must be released voluntarily.
- Circular Wait: A closed chain of processes exists such that each process holds at least one resource needed by the next process in the chain.

Deadlock Handling Strategies:
- Prevention: Break at least one of the 4 Coffman conditions (e.g., impose a strict linear ordering on resource acquisition to break Circular Wait).
- Avoidance: Use Banker's Algorithm to ensure the system only grants requests that keep the system in a safe state.
- Detection & Recovery: Allow deadlocks, detect cycles in the Resource Allocation Graph (single instance) or Wait-For Graph, and recover via process termination or resource preemption.

2. CPU Scheduling & Formulas
- Turnaround Time (TAT) = Completion Time - Arrival Time.
- Waiting Time (WT) = Turnaround Time - Burst Time.
- Response Time = First CPU Allocation Time - Arrival Time.
- Shortest Job First (SJF) / Shortest Remaining Time First (SRTF) achieves the minimum average waiting time among all scheduling algorithms, though it can cause starvation for long processes (solved using Aging).
- Round Robin uses a time quantum q. If q is very large it behaves like FCFS; if q is very small context-switch overhead dominates.

3. Virtual Memory & Thrashing
- Page Fault occurs when a referenced page is not in physical memory frames.
- Effective Access Time (EAT) = (1 - p) * ma + p * page_fault_time, where p is page fault rate and ma is memory access time.
- Belady's Anomaly: Increasing the number of page frames can paradoxically increase page faults in FIFO replacement, whereas LRU and Optimal are stack algorithms immune to Belady's Anomaly.
- Thrashing occurs when a process spends more time paging than executing, addressed via Working Set model or Page-Fault Frequency control.`,
  },
  {
    title: 'DBMS — Normalization, ACID & B+ Tree Indexing',
    type: 'text',
    text: `Database Management Systems Placement Notes

1. ACID Properties of Transactions
- Atomicity: Either all operations of a transaction commit, or none do (all-or-nothing, managed via Undo/Redo logs).
- Consistency: A transaction moves the database from one valid state to another preserving integrity constraints.
- Isolation: Concurrent execution of transactions yields the same result as some serial execution (Serializable isolation prevents Dirty Read, Non-Repeatable Read, and Phantom Read).
- Durability: Once committed, changes survive power loss or system crashes via Write-Ahead Logging (WAL).

2. Normal Forms (1NF to BCNF)
- 1NF: Every attribute holds atomic (indivisible) values; no repeating groups.
- 2NF: In 1NF and no partial dependency (no non-prime attribute depends on a proper subset of a candidate key).
- 3NF: In 2NF and no transitive dependency of a non-prime attribute on a candidate key. Formally, for every non-trivial FD X -> Y, either X is a superkey OR Y is a prime attribute.
- BCNF (Boyce-Codd Normal Form): Stronger than 3NF. For every non-trivial functional dependency X -> Y, X MUST be a superkey. BCNF is always lossless-join achievable, though dependency preservation is not guaranteed in every schema (3NF guarantees both lossless join and dependency preservation).

3. B+ Trees & Indexing
- B+ Trees store actual record pointers/data only in leaf nodes, while internal nodes store routing keys only. This maximizes branching factor (fan-out) and reduces tree height.
- All leaf nodes are linked in a doubly linked list, making range queries (e.g., BETWEEN 10 AND 50) extremely fast.
- Time complexity of search, insert, and delete in a B+ Tree of order m with N keys is O(log_m N).`,
  },
  {
    title: 'DSA — Complexity, Trees & Graph Algorithms',
    type: 'text',
    text: `Data Structures & Algorithms Placement Notes

1. Asymptotic Complexity & Master Theorem
- Master Theorem for recurrences T(n) = aT(n/b) + f(n) with a >= 1, b > 1:
  Case 1: If f(n) = O(n^(log_b(a) - epsilon)), then T(n) = Theta(n^(log_b(a))).
  Case 2: If f(n) = Theta(n^(log_b(a)) * log^k(n)), then T(n) = Theta(n^(log_b(a)) * log^(k+1)(n)).
  Case 3: If f(n) = Omega(n^(log_b(a) + epsilon)) and regularity holds, then T(n) = Theta(f(n)).
- Merge Sort: T(n) = 2T(n/2) + O(n) -> O(n log n) worst-case time, O(n) auxiliary space, stable.
- Quick Sort: O(n log n) average, O(n^2) worst-case (poor pivot), O(log n) stack space, in-place, unstable.

2. Trees & Heaps
- Balanced BST (AVL / Red-Black Tree): Search, Insert, Delete in O(log n) worst-case.
- Binary Heap: Build-Heap runs in O(n) bottom-up time; Extract-Min/Insert take O(log n).
- Lowest Common Ancestor (LCA) in a binary tree takes O(n) time in a single DFS pass, or O(log n) per query with Binary Lifting after O(n log n) preprocessing.

3. Graph Algorithms
- BFS (Queue) finds shortest paths in unweighted graphs in O(V + E).
- DFS (Recursion/Stack) detects cycles, finds Topological Sort (for DAGs), and Strongly Connected Components (Kosaraju / Tarjan in O(V + E)).
- Dijkstra's Algorithm finds single-source shortest paths for non-negative edge weights in O((V + E) log V) using a min-priority queue.
- Bellman-Ford handles negative edge weights and detects negative cycles in O(V * E).
- Kruskal's Minimum Spanning Tree runs in O(E log E) using Disjoint Set Union (Union by Rank + Path Compression).`,
  },
];

const SAMPLE_CHEAT_SHEET = {
  formulas: [
    {
      title: 'Turnaround & Waiting Time',
      formula: 'TAT = CT - AT,\\quad WT = TAT - BT',
      description: 'Core CPU scheduling metrics where CT = Completion Time, AT = Arrival Time, BT = Burst Time.',
      citation: 'Operating Systems — Deadlocks & CPU Scheduling • Pasted Note',
    },
    {
      title: 'Effective Access Time (Virtual Memory)',
      formula: 'EAT = (1 - p) \\cdot ma + p \\cdot t_{\\text{page fault}}',
      description: 'Calculates average memory access latency given page-fault probability p and memory access time ma.',
      citation: 'Operating Systems — Deadlocks & CPU Scheduling • Pasted Note',
    },
    {
      title: 'Master Theorem Recurrence',
      formula: 'T(n) = aT\\left(\\frac{n}{b}\\right) + f(n)',
      description: 'Compare f(n) against n^(log_b a) to determine asymptotic runtime for divide-and-conquer algorithms.',
      citation: 'DSA — Complexity, Trees & Graph Algorithms • Pasted Note',
    },
    {
      title: 'Dijkstra Priority Queue Complexity',
      formula: 'O((V + E)\\log V)',
      description: 'Single-source shortest path runtime with non-negative weights using a binary min-heap.',
      citation: 'DSA — Complexity, Trees & Graph Algorithms • Pasted Note',
    },
  ],
  definitions: [
    {
      term: 'Deadlock (Coffman Conditions)',
      definition:
        'Occurs only when Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait hold simultaneously.',
      citation: 'Operating Systems — Deadlocks & CPU Scheduling • Pasted Note',
    },
    {
      term: 'Belady’s Anomaly',
      definition:
        'Phenomenon in FIFO page replacement where increasing physical frames can increase the number of page faults.',
      citation: 'Operating Systems — Deadlocks & CPU Scheduling • Pasted Note',
    },
    {
      term: 'Boyce-Codd Normal Form (BCNF)',
      definition:
        'Every non-trivial functional dependency X -> Y must have X as a superkey; always lossless-join achievable.',
      citation: 'DBMS — Normalization, ACID & B+ Tree Indexing • Pasted Note',
    },
    {
      term: 'Write-Ahead Logging (WAL)',
      definition:
        'Ensures Durability by flushing transaction log records to stable storage before modifying database pages.',
      citation: 'DBMS — Normalization, ACID & B+ Tree Indexing • Pasted Note',
    },
  ],
  highYieldPoints: [
    {
      point: '3NF guarantees both lossless join and dependency preservation; BCNF always preserves lossless join but not always dependency preservation.',
      citation: 'DBMS — Normalization, ACID & B+ Tree Indexing • Pasted Note',
    },
    {
      point: 'B+ Tree leaf nodes are linked in a doubly linked list, making range queries very fast, with O(log_m N) search/insert/delete.',
      citation: 'DBMS — Normalization, ACID & B+ Tree Indexing • Pasted Note',
    },
    {
      point: 'Bottom-up Build-Heap runs in linear O(n) time, even though inserting n elements one by one takes O(n log n).',
      citation: 'DSA — Complexity, Trees & Graph Algorithms • Pasted Note',
    },
    {
      point: 'Banker’s Algorithm avoids deadlocks by checking whether granting a resource request leaves the system in a safe state.',
      citation: 'Operating Systems — Deadlocks & CPU Scheduling • Pasted Note',
    },
  ],
};

const SAMPLE_FLASHCARDS = [
  {
    front: 'What are the 4 Coffman conditions required for a deadlock?',
    back: 'Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait — all four must hold simultaneously.',
    citation: 'Operating Systems — Deadlocks & CPU Scheduling • Pasted Note',
  },
  {
    front: 'Which normal form allows a prime attribute on the RHS even if the LHS is not a superkey?',
    back: '3NF (Third Normal Form). BCNF strictly requires the LHS X to be a superkey for every non-trivial FD X -> Y.',
    citation: 'DBMS — Normalization, ACID & B+ Tree Indexing • Pasted Note',
  },
  {
    front: 'Why are B+ Trees preferred over B-Trees for database range queries?',
    back: 'B+ Trees store data pointers only in leaf nodes (higher fan-out) and link all leaves in a doubly linked list for fast sequential scans.',
    citation: 'DBMS — Normalization, ACID & B+ Tree Indexing • Pasted Note',
  },
  {
    front: 'What is the time complexity of building a binary heap bottom-up?',
    back: 'O(n) time.',
    citation: 'DSA — Complexity, Trees & Graph Algorithms • Pasted Note',
  },
  {
    front: 'When does Dijkstra’s algorithm fail, and which algorithm solves that case?',
    back: 'Dijkstra fails with negative edge weights. Bellman-Ford handles negative edge weights and detects negative cycles in O(V * E).',
    citation: 'DSA — Complexity, Trees & Graph Algorithms • Pasted Note',
  },
  {
    front: 'What causes Thrashing in virtual memory?',
    back: 'A process spends more time swapping pages in and out than executing instructions, mitigated by the Working Set model or Page-Fault Frequency control.',
    citation: 'Operating Systems — Deadlocks & CPU Scheduling • Pasted Note',
  },
];

async function seedSample() {
  await connectDB();

  let demoUser = await User.findOne({ email: DEMO_USER_EMAIL });
  if (!demoUser) {
    const passwordHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
    demoUser = await User.create({
      name: 'StudyMind Demo',
      email: DEMO_USER_EMAIL,
      passwordHash,
      isVerified: true,
      role: 'user',
    });
  }

  let notebook = await Notebook.findOne({ isSample: true });
  if (!notebook) {
    notebook = await Notebook.create({
      userId: demoUser._id,
      title: 'DSA, OS & DBMS Placement Prep (Sample)',
      description:
        'Explore curated CS placement notes: ask cited doubts, inspect the KaTeX cheat sheet, flip flashcards, or copy this notebook to your account.',
      isPublic: true,
      isSample: true,
    });
  } else {
    notebook.userId = demoUser._id;
    notebook.isPublic = true;
    notebook.isSample = true;
    await notebook.save();
  }

  // Clear previous sample children for clean idempotent seeding
  await Promise.all([
    Chunk.deleteMany({ notebookId: notebook._id }),
    Source.deleteMany({ notebookId: notebook._id }),
    CheatSheet.deleteMany({ notebookId: notebook._id }),
    FlashcardSet.deleteMany({ notebookId: notebook._id }),
  ]);

  const createdSources = [];
  for (const item of SAMPLE_SOURCES) {
    const chunks = chunkPlainText(item.text, 'Pasted Note');
    const embeddings = await embedDocuments(chunks.map((c) => c.text));

    const source = await Source.create({
      userId: demoUser._id,
      notebookId: notebook._id,
      type: 'text',
      title: item.title,
      pageCount: 1,
      status: 'ready',
      charCount: item.text.length,
    });

    await Chunk.insertMany(
      chunks.map((chunk, idx) => ({
        userId: demoUser._id,
        notebookId: notebook._id,
        sourceId: source._id,
        text: chunk.text,
        embedding: embeddings[idx],
        citationLabel: chunk.citationLabel,
        pageNumber: null,
        chunkIndex: chunk.chunkIndex,
      }))
    );

    createdSources.push(source);
    logger.info(`Seeded sample source: ${item.title} (${chunks.length} chunks)`);
  }

  const hashInput = createdSources
    .map((s) => `${s._id.toString()}:${s.charCount}:${new Date(s.updatedAt).getTime()}`)
    .join('|');
  const sourcesHash = crypto.createHash('sha256').update(hashInput).digest('hex');

  await Promise.all([
    CheatSheet.create({
      userId: demoUser._id,
      notebookId: notebook._id,
      sourceId: null,
      content: SAMPLE_CHEAT_SHEET,
      sourcesHash,
    }),
    FlashcardSet.create({
      userId: demoUser._id,
      notebookId: notebook._id,
      sourceId: null,
      title: 'Placement Prep Core Flashcards',
      cards: SAMPLE_FLASHCARDS,
    }),
  ]);

  logger.info('Sample workspace seeded successfully!', {
    notebookId: notebook._id.toString(),
    shareToken: notebook.shareToken,
  });
}

seedSample()
  .then(async () => {
    await disconnectDB();
    process.exit(0);
  })
  .catch(async (err) => {
    logger.error('Failed to seed sample workspace', { error: err.message });
    await disconnectDB().catch(() => {});
    process.exit(1);
  });
