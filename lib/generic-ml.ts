export type RawValue = string | number | boolean | null | undefined;
export type RawRow = Record<string, RawValue>;
export type ColumnKind = "numeric" | "categorical" | "text" | "date" | "identifier" | "empty";
export type AlgorithmKey = "decision-tree" | "random-forest" | "naive-bayes" | "gradient-boosted-tree";
export type EvaluationMode = "split" | "kfold" | "training";

export type ColumnProfile = {
  name: string;
  kind: ColumnKind;
  missing: number;
  unique: number;
  uniqueValues: string[];
  numericCount: number;
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
  mode?: string;
  isTargetCandidate: boolean;
  isFeatureCandidate: boolean;
  warning?: string;
};

export type DatasetProfile = {
  rowCount: number;
  columnCount: number;
  columns: ColumnProfile[];
  numericColumns: number;
  categoricalColumns: number;
  missingValues: number;
  duplicateRows: number;
  qualityScore: number;
  warnings: string[];
  insights: string[];
};

export type PreparedDataset = {
  X: number[][];
  y: string[];
  labels: string[];
  featureNames: string[];
  featureKinds: ColumnKind[];
  encoders: Record<string, Map<string, number>>;
  medians: Record<string, number>;
};

export type PredictionResult = {
  label: string;
  confidence: number;
  probabilities: Record<string, number>;
};

export type ClassifierModel = {
  algorithm: AlgorithmKey;
  labels: string[];
  featureNames: string[];
  predict: (row: RawRow) => PredictionResult;
  predictVector: (x: number[]) => PredictionResult;
  featureImportance: Record<string, number>;
  meta: Record<string, number | string>;
};

export type Metrics = {
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  correct: number;
  incorrect: number;
  total: number;
  labels: string[];
  confusionMatrix: number[][];
};

export type ModelRunResult = {
  algorithm: AlgorithmKey;
  algorithmName: string;
  metrics: Metrics;
  model: ClassifierModel;
  trainingRows: number;
  testingRows: number;
  evaluationLabel: string;
  durationMs: number;
};

const ALGORITHM_NAMES: Record<AlgorithmKey, string> = {
  "decision-tree": "Decision Tree",
  "random-forest": "Random Forest",
  "naive-bayes": "Naive Bayes",
  "gradient-boosted-tree": "Gradient Boosted Tree",
};

export function algorithmName(key: AlgorithmKey) {
  return ALGORITHM_NAMES[key];
}

function normalizeColumnName(value: string) {
  return value.toLowerCase().replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim();
}

export function isLikelyLeakageFeature(target: string, feature: string) {
  const targetName = normalizeColumnName(target);
  const featureName = normalizeColumnName(feature);
  if (!targetName || !featureName) return false;
  if (featureName === targetName) return true;

  // Domain-specific guard for the original sport dataset:
  // target "Kelompok Olahraga" must not be predicted using "Cabang Olahraga/Cabor",
  // because kelompok is derived from cabang and would inflate accuracy.
  const targetIsSportGroup = targetName.includes("kelompok olahraga") || targetName.includes("group olahraga") || targetName.includes("sports group");
  const featureIsSportBranch = featureName.includes("cabang olahraga") || featureName.includes("cabor") || featureName.includes("sport branch");
  if (targetIsSportGroup && featureIsSportBranch) return true;

  // Generic guard for label-like derived columns.
  const labelWords = ["target", "label", "kelas", "class", "kategori", "category", "hasil", "prediksi", "prediction", "rekomendasi", "recommendation"];
  const targetHasLabelWord = labelWords.some((word) => targetName.includes(word));
  const featureHasLabelWord = labelWords.some((word) => featureName.includes(word));
  if (targetHasLabelWord && featureHasLabelWord) return true;

  return false;
}

export function sanitizeFeatures(profile: DatasetProfile, target: string, features: string[]) {
  const seen = new Set<string>();
  return features.filter((feature) => {
    if (seen.has(feature)) return false;
    seen.add(feature);
    const column = profile.columns.find((item) => item.name === feature);
    if (!column) return false;
    if (column.name === target) return false;
    if (!column.isFeatureCandidate) return false;
    if (isLikelyLeakageFeature(target, column.name)) return false;
    return true;
  });
}

export function formatPercent(value: number, digits = 2) {
  if (!Number.isFinite(value)) return "0,00%";
  return `${(value * 100).toLocaleString("id-ID", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}%`;
}

export function normalizeHeader(value: unknown) {
  const text = String(value ?? "").trim();
  return text || "Kolom Tanpa Nama";
}

export function cleanRows(rows: RawRow[]) {
  return rows
    .map((row) => {
      const next: RawRow = {};
      Object.entries(row).forEach(([key, value]) => {
        const header = normalizeHeader(key);
        if (typeof value === "string") {
          const trimmed = value.trim();
          next[header] = trimmed === "" ? null : trimmed;
        } else if (value === undefined) {
          next[header] = null;
        } else {
          next[header] = value as RawValue;
        }
      });
      return next;
    })
    .filter((row) => Object.values(row).some((value) => !isMissing(value)));
}

export function isMissing(value: RawValue) {
  return value === null || value === undefined || String(value).trim() === "";
}

function toNumber(value: RawValue) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  const normalized = String(value ?? "")
    .trim()
    .replace(/\./g, "")
    .replace(",", ".");
  if (normalized === "") return NaN;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function median(values: number[]) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mode(values: string[]) {
  const counts = new Map<string, number>();
  values.forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

export function profileDataset(rows: RawRow[]): DatasetProfile {
  const cleaned = cleanRows(rows);
  const columns = [...new Set(cleaned.flatMap((row) => Object.keys(row)))];
  const duplicateRows = cleaned.length - new Set(cleaned.map((row) => JSON.stringify(row))).size;

  const profiles: ColumnProfile[] = columns.map((name) => {
    const values = cleaned.map((row) => row[name]);
    const present = values.filter((value) => !isMissing(value));
    const asText = present.map((value) => String(value).trim());
    const uniqueValues = [...new Set(asText)].slice(0, 80);
    const nums = present.map(toNumber).filter(Number.isFinite);
    const numericRatio = present.length ? nums.length / present.length : 0;
    const unique = new Set(asText).size;
    const lowerName = name.toLowerCase();
    const looksIdentifier =
      unique > Math.max(25, cleaned.length * 0.85) ||
      /(^id$|kode|nomor|no\.?|nama|email|telepon|phone|alamat)/i.test(lowerName);
    const dateCount = asText.filter((value) => !Number.isNaN(Date.parse(value))).length;
    const dateRatio = present.length ? dateCount / present.length : 0;
    let kind: ColumnKind = "categorical";

    if (present.length === 0) kind = "empty";
    else if (looksIdentifier) kind = "identifier";
    else if (numericRatio >= 0.8) kind = "numeric";
    else if (dateRatio >= 0.8) kind = "date";
    else if (unique > Math.max(30, cleaned.length * 0.35)) kind = "text";
    else kind = "categorical";

    const avg = nums.length ? nums.reduce((sum, value) => sum + value, 0) / nums.length : undefined;
    const missing = values.length - present.length;
    const warning =
      kind === "identifier"
        ? "Kemungkinan kolom ID/identifier; biasanya tidak disarankan sebagai fitur atau target."
        : missing > 0
          ? "Memiliki data kosong. Sistem bisa melakukan imputasi otomatis."
          : undefined;

    return {
      name,
      kind,
      missing,
      unique,
      uniqueValues,
      numericCount: nums.length,
      min: nums.length ? Math.min(...nums) : undefined,
      max: nums.length ? Math.max(...nums) : undefined,
      mean: avg,
      median: nums.length ? median(nums) : undefined,
      mode: asText.length ? mode(asText) : undefined,
      isTargetCandidate: kind === "categorical" && unique >= 2 && unique <= Math.max(30, cleaned.length * 0.5),
      isFeatureCandidate: kind === "numeric" || kind === "categorical",
      warning,
    };
  });

  const missingValues = profiles.reduce((sum, column) => sum + column.missing, 0);
  const warnings = profiles.filter((column) => column.warning).map((column) => `${column.name}: ${column.warning}`);
  const numericColumns = profiles.filter((column) => column.kind === "numeric").length;
  const categoricalColumns = profiles.filter((column) => column.kind === "categorical").length;
  let qualityScore = 100;
  if (cleaned.length < 20) qualityScore -= 18;
  if (missingValues > 0) qualityScore -= Math.min(28, (missingValues / Math.max(1, cleaned.length * Math.max(1, columns.length))) * 100);
  if (duplicateRows > 0) qualityScore -= Math.min(15, (duplicateRows / Math.max(1, cleaned.length)) * 100);
  const targetCandidates = profiles.filter((column) => column.isTargetCandidate).length;
  if (targetCandidates === 0) qualityScore -= 25;
  qualityScore = Math.max(0, Math.round(qualityScore));

  const insights = [
    `${cleaned.length.toLocaleString("id-ID")} baris dan ${columns.length.toLocaleString("id-ID")} kolom terdeteksi.`,
    `${numericColumns} kolom numerik dan ${categoricalColumns} kolom kategorikal siap dianalisis.`,
    targetCandidates > 0
      ? `${targetCandidates} kolom berpotensi menjadi target klasifikasi.`
      : "Belum ditemukan target kategorikal yang ideal untuk klasifikasi.",
    missingValues > 0
      ? `${missingValues.toLocaleString("id-ID")} nilai kosong ditemukan; cleaning direkomendasikan.`
      : "Tidak ada missing value pada dataset aktif.",
    duplicateRows > 0
      ? `${duplicateRows.toLocaleString("id-ID")} baris duplikat terdeteksi.`
      : "Tidak ada duplikasi baris yang terlihat.",
  ];

  return {
    rowCount: cleaned.length,
    columnCount: columns.length,
    columns: profiles,
    numericColumns,
    categoricalColumns,
    missingValues,
    duplicateRows,
    qualityScore,
    warnings,
    insights,
  };
}

export function suggestTarget(profile: DatasetProfile) {
  const candidates = profile.columns
    .filter((column) => column.isTargetCandidate)
    .sort((a, b) => a.unique - b.unique);
  return candidates.at(-1)?.name ?? candidates[0]?.name ?? profile.columns.at(-1)?.name ?? "";
}

export function suggestFeatures(profile: DatasetProfile, target: string) {
  return sanitizeFeatures(profile, target, profile.columns.map((column) => column.name));
}

export function getTargetDistribution(rows: RawRow[], target: string) {
  const counts = new Map<string, number>();
  rows.forEach((row) => {
    const label = String(row[target] ?? "").trim();
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
  });
  return [...counts.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
}

function seededRandom(seed: number) {
  let t = seed + 0x6d2b79f5;
  return () => {
    t += 0x6d2b79f5;
    let x = Math.imul(t ^ (t >>> 15), t | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], seed = 42) {
  const random = seededRandom(seed);
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function splitRows<T>(rows: T[], testRatio = 0.2, seed = 42) {
  const shuffled = shuffle(rows, seed);
  const testSize = Math.max(1, Math.round(rows.length * testRatio));
  return {
    training: shuffled.slice(testSize),
    testing: shuffled.slice(0, testSize),
  };
}

function createKFold<T>(rows: T[], folds = 10, seed = 42) {
  const shuffled = shuffle(rows, seed);
  const k = Math.min(Math.max(2, folds), Math.max(2, rows.length));
  return Array.from({ length: k }, (_, foldIndex) => {
    const testing = shuffled.filter((_, index) => index % k === foldIndex);
    const training = shuffled.filter((_, index) => index % k !== foldIndex);
    return { training, testing };
  });
}

export function prepareDataset(rows: RawRow[], target: string, features: string[], profile?: DatasetProfile): PreparedDataset {
  const activeProfile = profile ?? profileDataset(rows);
  const safeFeatures = sanitizeFeatures(activeProfile, target, features);
  const featureProfiles = safeFeatures.map((feature) => activeProfile.columns.find((column) => column.name === feature));
  const encoders: Record<string, Map<string, number>> = {};
  const medians: Record<string, number> = {};

  featureProfiles.forEach((column) => {
    if (!column) return;
    if (column.kind === "numeric") {
      const nums = rows.map((row) => toNumber(row[column.name])).filter(Number.isFinite);
      medians[column.name] = median(nums);
    } else {
      const values = rows
        .map((row) => String(row[column.name] ?? "__MISSING__").trim() || "__MISSING__")
        .filter(Boolean);
      encoders[column.name] = new Map([...new Set(values)].sort().map((value, index) => [value, index]));
    }
  });

  const X: number[][] = [];
  const y: string[] = [];
  rows.forEach((row) => {
    const label = String(row[target] ?? "").trim();
    if (!label) return;
    const vector = safeFeatures.map((feature, index) => {
      const column = featureProfiles[index];
      if (!column || column.kind === "numeric") {
        const value = toNumber(row[feature]);
        return Number.isFinite(value) ? value : (medians[feature] ?? 0);
      }
      const text = String(row[feature] ?? "__MISSING__").trim() || "__MISSING__";
      const encoder = encoders[feature] ?? new Map<string, number>();
      return encoder.get(text) ?? -1;
    });
    if (vector.every(Number.isFinite)) {
      X.push(vector);
      y.push(label);
    }
  });

  return {
    X,
    y,
    labels: [...new Set(y)].sort(),
    featureNames: safeFeatures,
    featureKinds: featureProfiles.map((column) => column?.kind ?? "numeric"),
    encoders,
    medians,
  };
}

function vectorizeRow(row: RawRow, prepared: PreparedDataset) {
  return prepared.featureNames.map((feature, index) => {
    if (prepared.featureKinds[index] === "numeric") {
      const value = toNumber(row[feature]);
      return Number.isFinite(value) ? value : (prepared.medians[feature] ?? 0);
    }
    const text = String(row[feature] ?? "__MISSING__").trim() || "__MISSING__";
    return prepared.encoders[feature]?.get(text) ?? -1;
  });
}

function normalizeProbabilities(scores: Record<string, number>) {
  const values = Object.values(scores);
  const max = Math.max(...values);
  const expEntries = Object.entries(scores).map(([label, value]) => [label, Math.exp(value - max)] as const);
  const total = expEntries.reduce((sum, [, value]) => sum + value, 0) || 1;
  return Object.fromEntries(expEntries.map(([label, value]) => [label, value / total]));
}

function bestLabel(probabilities: Record<string, number>) {
  const [label, confidence] = Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  return { label, confidence };
}

type TreeNode = {
  prediction: string;
  probabilities: Record<string, number>;
  featureIndex?: number;
  threshold?: number;
  left?: TreeNode;
  right?: TreeNode;
  gain?: number;
};

function weightedCounts(y: string[], indices: number[], labels: string[], weights?: number[]) {
  const counts = Object.fromEntries(labels.map((label) => [label, 0]));
  let total = 0;
  indices.forEach((index) => {
    const weight = weights?.[index] ?? 1;
    counts[y[index]] += weight;
    total += weight;
  });
  return { counts, total };
}

function giniFromCounts(counts: Record<string, number>, total: number) {
  if (total <= 0) return 0;
  return 1 - Object.values(counts).reduce((sum, count) => sum + (count / total) ** 2, 0);
}

function nodePrediction(y: string[], indices: number[], labels: string[], weights?: number[]) {
  const { counts, total } = weightedCounts(y, indices, labels, weights);
  const probabilities = Object.fromEntries(labels.map((label) => [label, (counts[label] + 1) / (total + labels.length)]));
  const prediction = Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0]?.[0] ?? labels[0];
  return { prediction, probabilities };
}

function candidateThresholds(values: number[]) {
  const sorted = [...new Set(values)].filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length <= 1) return [];
  const thresholds: number[] = [];
  const maxCandidates = 18;
  const step = Math.max(1, Math.floor((sorted.length - 1) / maxCandidates));
  for (let i = 1; i < sorted.length; i += step) {
    thresholds.push((sorted[i - 1] + sorted[i]) / 2);
  }
  return [...new Set(thresholds)];
}

function trainTree(
  X: number[][],
  y: string[],
  labels: string[],
  indices: number[],
  options: { maxDepth: number; minSamples: number; featureSubset?: number[]; weights?: number[] },
  depth = 0,
): TreeNode {
  const base = nodePrediction(y, indices, labels, options.weights);
  const uniqueLabels = new Set(indices.map((index) => y[index]));
  if (depth >= options.maxDepth || indices.length < options.minSamples || uniqueLabels.size <= 1) {
    return base;
  }

  const { counts: parentCounts, total: parentTotal } = weightedCounts(y, indices, labels, options.weights);
  const parentGini = giniFromCounts(parentCounts, parentTotal);
  const features = options.featureSubset ?? X[0]?.map((_, index) => index) ?? [];
  type SplitCandidate = {
    featureIndex: number;
    threshold: number;
    left: number[];
    right: number[];
    gain: number;
  };
  let best: SplitCandidate | undefined;

  features.forEach((featureIndex) => {
    const thresholds = candidateThresholds(indices.map((index) => X[index][featureIndex]));
    thresholds.forEach((threshold) => {
      const left = indices.filter((index) => X[index][featureIndex] <= threshold);
      const right = indices.filter((index) => X[index][featureIndex] > threshold);
      if (left.length < options.minSamples || right.length < options.minSamples) return;
      const leftCounts = weightedCounts(y, left, labels, options.weights);
      const rightCounts = weightedCounts(y, right, labels, options.weights);
      const leftGini = giniFromCounts(leftCounts.counts, leftCounts.total);
      const rightGini = giniFromCounts(rightCounts.counts, rightCounts.total);
      const weightedGini = (leftCounts.total / parentTotal) * leftGini + (rightCounts.total / parentTotal) * rightGini;
      const gain = parentGini - weightedGini;
      if (!best || gain > best.gain) {
        best = { featureIndex, threshold, left, right, gain };
      }
    });
  });

  const chosen = best as SplitCandidate | undefined;
  if (!chosen || chosen.gain <= 1e-9) return base;

  return {
    ...base,
    featureIndex: chosen.featureIndex,
    threshold: chosen.threshold,
    gain: chosen.gain,
    left: trainTree(X, y, labels, chosen.left, options, depth + 1),
    right: trainTree(X, y, labels, chosen.right, options, depth + 1),
  };
}

function predictTree(node: TreeNode, x: number[]): PredictionResult {
  let current = node;
  while (current.featureIndex !== undefined && current.threshold !== undefined && current.left && current.right) {
    current = x[current.featureIndex] <= current.threshold ? current.left : current.right;
  }
  const { label, confidence } = bestLabel(current.probabilities);
  return { label, confidence, probabilities: current.probabilities };
}

function collectImportance(node: TreeNode, featureNames: string[], store: Record<string, number>, multiplier = 1) {
  if (node.featureIndex !== undefined && node.gain) {
    const feature = featureNames[node.featureIndex];
    store[feature] = (store[feature] ?? 0) + node.gain * multiplier;
  }
  if (node.left) collectImportance(node.left, featureNames, store, multiplier);
  if (node.right) collectImportance(node.right, featureNames, store, multiplier);
}

function normalizeImportance(raw: Record<string, number>, featureNames: string[]) {
  const total = Object.values(raw).reduce((sum, value) => sum + value, 0) || 1;
  return Object.fromEntries(featureNames.map((feature) => [feature, (raw[feature] ?? 0) / total]));
}

function makeModelFromTree(algorithm: AlgorithmKey, prepared: PreparedDataset, tree: TreeNode): ClassifierModel {
  const rawImportance: Record<string, number> = {};
  collectImportance(tree, prepared.featureNames, rawImportance);
  return {
    algorithm,
    labels: prepared.labels,
    featureNames: prepared.featureNames,
    predict: (row) => predictTree(tree, vectorizeRow(row, prepared)),
    predictVector: (x) => predictTree(tree, x),
    featureImportance: normalizeImportance(rawImportance, prepared.featureNames),
    meta: { treeDepth: 6 },
  };
}

export function trainDecisionTree(prepared: PreparedDataset, maxDepth = 6): ClassifierModel {
  const indices = prepared.X.map((_, index) => index);
  const tree = trainTree(prepared.X, prepared.y, prepared.labels, indices, { maxDepth, minSamples: 2 });
  return makeModelFromTree("decision-tree", prepared, tree);
}

export function trainRandomForest(prepared: PreparedDataset, treeCount = 24, maxDepth = 7, seed = 42): ClassifierModel {
  const random = seededRandom(seed);
  const trees: TreeNode[] = [];
  const featureCount = prepared.featureNames.length;
  const subsetSize = Math.max(1, Math.round(Math.sqrt(featureCount)));

  for (let i = 0; i < treeCount; i += 1) {
    const indices = prepared.X.map(() => Math.floor(random() * prepared.X.length));
    const featureSubset = shuffle(
      Array.from({ length: featureCount }, (_, index) => index),
      seed + i + 10,
    ).slice(0, subsetSize);
    trees.push(
      trainTree(prepared.X, prepared.y, prepared.labels, indices, {
        maxDepth,
        minSamples: 2,
        featureSubset,
      }),
    );
  }

  const rawImportance: Record<string, number> = {};
  trees.forEach((tree) => collectImportance(tree, prepared.featureNames, rawImportance));

  function predictVector(x: number[]) {
    const scores = Object.fromEntries(prepared.labels.map((label) => [label, 0]));
    trees.forEach((tree) => {
      const result = predictTree(tree, x);
      Object.entries(result.probabilities).forEach(([label, probability]) => {
        scores[label] += probability;
      });
    });
    const probabilities = Object.fromEntries(Object.entries(scores).map(([label, score]) => [label, score / trees.length]));
    const { label, confidence } = bestLabel(probabilities);
    return { label, confidence, probabilities };
  }

  return {
    algorithm: "random-forest",
    labels: prepared.labels,
    featureNames: prepared.featureNames,
    predict: (row) => predictVector(vectorizeRow(row, prepared)),
    predictVector,
    featureImportance: normalizeImportance(rawImportance, prepared.featureNames),
    meta: { treeCount, maxDepth },
  };
}

export function trainNaiveBayes(prepared: PreparedDataset): ClassifierModel {
  const labels = prepared.labels;
  const summaries: Record<string, { prior: number; mean: number[]; variance: number[] }> = {};

  labels.forEach((label) => {
    const rows = prepared.X.filter((_, index) => prepared.y[index] === label);
    const prior = rows.length / prepared.X.length;
    const mean = prepared.featureNames.map((_, featureIndex) => {
      const values = rows.map((row) => row[featureIndex]);
      return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
    });
    const variance = prepared.featureNames.map((_, featureIndex) => {
      const values = rows.map((row) => row[featureIndex]);
      const avg = mean[featureIndex];
      return values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / Math.max(1, values.length) + 1e-6;
    });
    summaries[label] = { prior, mean, variance };
  });

  function predictVector(x: number[]) {
    const scores: Record<string, number> = {};
    labels.forEach((label) => {
      const summary = summaries[label];
      let logProb = Math.log(summary.prior || 1e-9);
      x.forEach((value, index) => {
        const variance = summary.variance[index];
        const mean = summary.mean[index];
        logProb += -0.5 * Math.log(2 * Math.PI * variance) - ((value - mean) ** 2) / (2 * variance);
      });
      scores[label] = logProb;
    });
    const probabilities = normalizeProbabilities(scores);
    const { label, confidence } = bestLabel(probabilities);
    return { label, confidence, probabilities };
  }

  const importance = Object.fromEntries(prepared.featureNames.map((feature) => [feature, 1 / prepared.featureNames.length]));

  return {
    algorithm: "naive-bayes",
    labels,
    featureNames: prepared.featureNames,
    predict: (row) => predictVector(vectorizeRow(row, prepared)),
    predictVector,
    featureImportance: importance,
    meta: { distribution: "Gaussian" },
  };
}

export function trainGradientBoostedTree(prepared: PreparedDataset, estimators = 32, maxDepth = 2, learningRate = 0.7, seed = 42): ClassifierModel {
  const labels = prepared.labels;
  const weights = Array(prepared.X.length).fill(1 / Math.max(1, prepared.X.length));
  const ensemble: { tree: TreeNode; alpha: number }[] = [];
  const random = seededRandom(seed);

  for (let i = 0; i < estimators; i += 1) {
    const indices = prepared.X.map(() => {
      const r = random();
      let cumulative = 0;
      for (let j = 0; j < weights.length; j += 1) {
        cumulative += weights[j];
        if (r <= cumulative) return j;
      }
      return weights.length - 1;
    });
    const tree = trainTree(prepared.X, prepared.y, labels, indices, { maxDepth, minSamples: 2, weights });
    let error = 0;
    prepared.X.forEach((x, index) => {
      if (predictTree(tree, x).label !== prepared.y[index]) error += weights[index];
    });
    const k = labels.length;
    error = Math.max(1e-6, Math.min(1 - 1 / k - 1e-6, error));
    const alpha = learningRate * (Math.log((1 - error) / error) + Math.log(Math.max(1, k - 1)));
    if (!Number.isFinite(alpha) || alpha <= 0) continue;
    prepared.X.forEach((x, index) => {
      if (predictTree(tree, x).label !== prepared.y[index]) weights[index] *= Math.exp(alpha);
    });
    const total = weights.reduce((sum, value) => sum + value, 0) || 1;
    weights.forEach((_, index) => {
      weights[index] /= total;
    });
    ensemble.push({ tree, alpha });
  }

  if (ensemble.length === 0) {
    return trainDecisionTree(prepared, maxDepth);
  }

  const rawImportance: Record<string, number> = {};
  ensemble.forEach(({ tree, alpha }) => collectImportance(tree, prepared.featureNames, rawImportance, alpha));

  function predictVector(x: number[]) {
    const scores = Object.fromEntries(labels.map((label) => [label, 0]));
    ensemble.forEach(({ tree, alpha }) => {
      const prediction = predictTree(tree, x);
      scores[prediction.label] += alpha;
    });
    const probabilities = normalizeProbabilities(scores);
    const { label, confidence } = bestLabel(probabilities);
    return { label, confidence, probabilities };
  }

  return {
    algorithm: "gradient-boosted-tree",
    labels,
    featureNames: prepared.featureNames,
    predict: (row) => predictVector(vectorizeRow(row, prepared)),
    predictVector,
    featureImportance: normalizeImportance(rawImportance, prepared.featureNames),
    meta: { estimators: ensemble.length, maxDepth, learningRate },
  };
}

export function trainModel(algorithm: AlgorithmKey, prepared: PreparedDataset): ClassifierModel {
  if (algorithm === "decision-tree") return trainDecisionTree(prepared);
  if (algorithm === "random-forest") return trainRandomForest(prepared);
  if (algorithm === "naive-bayes") return trainNaiveBayes(prepared);
  return trainGradientBoostedTree(prepared);
}

export function calculateMetrics(labels: string[], actual: string[], predicted: string[]): Metrics {
  const matrix = labels.map(() => labels.map(() => 0));
  actual.forEach((label, index) => {
    const actualIndex = labels.indexOf(label);
    const predictedIndex = labels.indexOf(predicted[index]);
    if (actualIndex >= 0 && predictedIndex >= 0) matrix[actualIndex][predictedIndex] += 1;
  });

  const correct = matrix.reduce((sum, row, index) => sum + row[index], 0);
  const total = Math.max(1, actual.length);
  const perClass = labels.map((_, index) => {
    const tp = matrix[index][index];
    const fp = matrix.reduce((sum, row, rowIndex) => (rowIndex === index ? sum : sum + row[index]), 0);
    const fn = matrix[index].reduce((sum, value, colIndex) => (colIndex === index ? sum : sum + value), 0);
    const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
    const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
    const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    return { precision, recall, f1 };
  });

  return {
    accuracy: correct / total,
    precision: perClass.reduce((sum, value) => sum + value.precision, 0) / Math.max(1, labels.length),
    recall: perClass.reduce((sum, value) => sum + value.recall, 0) / Math.max(1, labels.length),
    f1: perClass.reduce((sum, value) => sum + value.f1, 0) / Math.max(1, labels.length),
    correct,
    incorrect: actual.length - correct,
    total: actual.length,
    labels,
    confusionMatrix: matrix,
  };
}

function evaluateRows(algorithm: AlgorithmKey, trainingRows: RawRow[], testingRows: RawRow[], target: string, features: string[]) {
  const trainingProfile = profileDataset(trainingRows);
  const trainPrepared = prepareDataset(trainingRows, target, features, trainingProfile);
  const model = trainModel(algorithm, trainPrepared);
  const actual: string[] = [];
  const predicted: string[] = [];

  testingRows.forEach((row) => {
    const label = String(row[target] ?? "").trim();
    if (!label) return;
    const vector = vectorizeRow(row, trainPrepared);
    if (!vector.every(Number.isFinite)) return;
    actual.push(label);
    predicted.push(model.predictVector(vector).label);
  });

  const labels = [...new Set([...trainPrepared.labels, ...actual])].sort();
  return { metrics: calculateMetrics(labels, actual, predicted), trainingRows: trainPrepared.y.length, testingRows: actual.length };
}

function averageMetrics(parts: Metrics[], labels: string[]): Metrics {
  const total = parts.reduce((sum, part) => sum + part.total, 0) || 1;
  const correct = parts.reduce((sum, part) => sum + part.correct, 0);
  const matrix = labels.map((_, row) => labels.map((_, col) => parts.reduce((sum, part) => sum + (part.confusionMatrix[row]?.[col] ?? 0), 0)));
  return {
    accuracy: correct / total,
    precision: parts.reduce((sum, part) => sum + part.precision, 0) / Math.max(1, parts.length),
    recall: parts.reduce((sum, part) => sum + part.recall, 0) / Math.max(1, parts.length),
    f1: parts.reduce((sum, part) => sum + part.f1, 0) / Math.max(1, parts.length),
    correct,
    incorrect: total - correct,
    total,
    labels,
    confusionMatrix: matrix,
  };
}

export function runModelEvaluation(
  rows: RawRow[],
  target: string,
  features: string[],
  algorithm: AlgorithmKey,
  options: { mode: EvaluationMode; testRatio?: number; folds?: number; seed?: number },
): ModelRunResult {
  const start = performance.now();
  const profile = profileDataset(rows);
  const safeFeatures = sanitizeFeatures(profile, target, features);
  const seed = options.seed ?? 42;
  const labels = [...new Set(rows.map((row) => String(row[target] ?? "").trim()).filter(Boolean))].sort();
  let metrics: Metrics;
  let trainingRows = rows.length;
  let testingRows = rows.length;
  let evaluationLabel = "Training Set Evaluation";

  if (options.mode === "split") {
    const ratio = options.testRatio ?? 0.2;
    const split = splitRows(rows, ratio, seed);
    const evaluated = evaluateRows(algorithm, split.training, split.testing, target, safeFeatures);
    metrics = evaluated.metrics;
    trainingRows = evaluated.trainingRows;
    testingRows = evaluated.testingRows;
    evaluationLabel = `Split Validation ${Math.round((1 - ratio) * 100)}:${Math.round(ratio * 100)}`;
  } else if (options.mode === "kfold") {
    const k = options.folds ?? 10;
    const evaluatedParts = createKFold(rows, k, seed).map(({ training, testing }) => evaluateRows(algorithm, training, testing, target, safeFeatures));
    const parts = evaluatedParts.map((item) => item.metrics);
    metrics = averageMetrics(parts, labels);
    trainingRows = Math.round(rows.length * ((k - 1) / k));
    testingRows = Math.round(rows.length / k);
    evaluationLabel = `${k}-Fold Cross Validation`;
  } else {
    const prepared = prepareDataset(rows, target, safeFeatures, profile);
    const model = trainModel(algorithm, prepared);
    const actual = prepared.y;
    const predicted = prepared.X.map((x) => model.predictVector(x).label);
    metrics = calculateMetrics(prepared.labels, actual, predicted);
    trainingRows = prepared.y.length;
    testingRows = prepared.y.length;
    evaluationLabel = "Training Set Evaluation";
  }

  const finalPrepared = prepareDataset(rows, target, safeFeatures, profile);
  const model = trainModel(algorithm, finalPrepared);
  const durationMs = performance.now() - start;

  return {
    algorithm,
    algorithmName: algorithmName(algorithm),
    metrics,
    model,
    trainingRows,
    testingRows,
    evaluationLabel,
    durationMs,
  };
}

export function downloadFile(fileName: string, text: string, type = "text/plain;charset=utf-8") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function rowsToCsv(rows: RawRow[]) {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const escape = (value: RawValue) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  return [columns.join(","), ...rows.map((row) => columns.map((column) => escape(row[column])).join(","))].join("\n");
}
