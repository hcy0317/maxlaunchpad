import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { InstalledApp } from '../../../shared/types';

interface InstalledAppPickerProps {
  onSelect: (app: InstalledApp) => void;
}

export const InstalledAppPicker = memo(function InstalledAppPicker({
  onSelect,
}: InstalledAppPickerProps) {
  const { t } = useTranslation();
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [lookup, setLookup] = useState<'idle' | 'requested' | 'empty'>('idle');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(-1);
  const list = useRef<HTMLDivElement>(null);
  const blurTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (lookup !== 'requested') return;
    let active = true;
    void window.electronAPI.listInstalledApps().then(
      (result) => {
        if (!active) return;
        // IPC also returns an empty list on a cold scan failure. Retry on the next focus.
        if (result.apps.length) setApps(result.apps);
        else setLookup('empty');
      },
      () => {
        if (active) setLookup('idle');
      },
    );
    return () => {
      active = false;
    };
  }, [lookup]);

  useEffect(() => () => window.clearTimeout(blurTimer.current), []);

  const show = (source: 'focus' | 'change') => {
    window.clearTimeout(blurTimer.current);
    if (source === 'focus' || lookup === 'idle') setLookup('requested');
    setOpen(true);
  };

  const choose = useCallback(
    (app: InstalledApp) => {
      onSelect(app);
      setQuery('');
      setSelected(-1);
      setOpen(false);
    },
    [onSelect],
  );

  const entries = useMemo(
    () => apps.map((app, index) => ({ app, key: `${app.filePath}-${index}` })),
    [apps],
  );

  const matches = useMemo(() => {
    const search = query.trim().toLowerCase();
    return search ? entries.filter(({ app }) => app.label.toLowerCase().includes(search)) : entries;
  }, [entries, query]);

  // Keep the list stable while navigating. Only the old and new highlights change.
  const items = useMemo(
    () =>
      open &&
      matches.map(({ app, key }, index) => (
        <div
          key={key}
          className="dropdown-item"
          onMouseDown={() => choose(app)}
          onMouseEnter={() => setSelected(index)}
        >
          {app.label}
        </div>
      )),
    [open, matches, choose],
  );

  useLayoutEffect(() => {
    if (selected < 0) return;
    const item = list.current?.children[selected];
    if (!item) return;
    item.classList.add('selected');
    item.scrollIntoView({ block: 'nearest' });
    return () => item.classList.remove('selected');
  }, [selected, items]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      setSelected(-1);
      return;
    }
    if (!matches.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      setSelected((index) => {
        if (index < 0) return direction === 1 ? 0 : matches.length - 1;
        return (index + direction + matches.length) % matches.length;
      });
    } else if (event.key === 'Enter' && matches[selected]) {
      event.preventDefault();
      choose(matches[selected].app);
    }
  };

  return (
    <>
      <input
        type="text"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setSelected(-1);
          show('change');
        }}
        onFocus={() => show('focus')}
        onBlur={() => {
          blurTimer.current = window.setTimeout(() => setOpen(false), 200);
        }}
        onKeyDown={handleKeyDown}
        placeholder={t('modals.editKey.quickSelectPlaceholder')}
      />
      {open && matches.length > 0 && (
        <div
          ref={list}
          className="dropdown-menu app-picker-dropdown"
          style={{ left: 0, right: 0, maxHeight: '200px', overflowY: 'auto' }}
        >
          {items}
        </div>
      )}
    </>
  );
});
