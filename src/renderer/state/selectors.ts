import type { KeyConfig, TabConfig } from '../../shared/types';

type KeyIndex = ReadonlyMap<string, ReadonlyMap<string, KeyConfig>>;

// Key edits replace the array. Both physical and virtual keys share its derived lookup.
const keyIndexes = new WeakMap<readonly KeyConfig[], KeyIndex>();

function matchesQuery(key: KeyConfig, query: string): boolean {
  return Boolean(
    key.label.toLowerCase().includes(query) ||
      key.filePath.toLowerCase().includes(query) ||
      key.id.toLowerCase().includes(query) ||
      key.arguments?.toLowerCase().includes(query) ||
      key.workingDirectory?.toLowerCase().includes(query) ||
      key.description?.toLowerCase().includes(query),
  );
}

function indexKeys(keys: readonly KeyConfig[], query?: string): KeyIndex {
  const byTab = new Map<string, Map<string, KeyConfig>>();
  for (const key of keys) {
    if (query && !matchesQuery(key, query)) continue;
    let tab = byTab.get(key.tabId);
    if (!tab) {
      tab = new Map();
      byTab.set(key.tabId, tab);
    }
    // Preserve the first binding at a position, including in hand-edited profiles.
    if (!tab.has(key.id)) tab.set(key.id, key);
  }
  return byTab;
}

// null disables filtering. An empty index means a non-empty query matched nothing.
export function selectMatchingKeys(keys: readonly KeyConfig[], query: string): KeyIndex | null {
  return query.trim() ? indexKeys(keys, query.toLowerCase()) : null;
}

export function selectTabLabel(
  tabs: readonly TabConfig[] | undefined,
  tabId: string,
): string | undefined {
  return tabs?.find((tab) => tab.id === tabId)?.label;
}

export function selectKeyConfig(
  keys: readonly KeyConfig[] | undefined,
  tabId: string,
  keyId: string,
): KeyConfig | undefined {
  if (!keys) return undefined;
  let index = keyIndexes.get(keys);
  if (!index) {
    index = indexKeys(keys);
    keyIndexes.set(keys, index);
  }
  return index.get(tabId)?.get(keyId);
}
