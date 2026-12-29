import type { ChangeEvent, KeyboardEvent, ReactElement } from 'react';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { IS_MAC } from '../../platform';
import { useAppState, useDispatch } from '../../state/store';
import { CloseIcon, SearchIcon } from '../common/Icons';

export function SearchBox(): ReactElement {
  const { searchQuery } = useAppState().ui;
  return <SearchInput query={searchQuery} />;
}

const SearchInput = memo(function SearchInput({ query }: { query: string }) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const [isFocused, setIsFocused] = useState(false);

  const handleSearchChange = (e: ChangeEvent<HTMLInputElement>) => {
    dispatch({ type: 'SET_SEARCH_QUERY', query: e.target.value });
  };

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      dispatch({ type: 'SET_SEARCH_QUERY', query: '' });
      (e.target as HTMLInputElement).blur();
    }
  };

  const handleClear = () => {
    dispatch({ type: 'SET_SEARCH_QUERY', query: '' });
    document.getElementById('search-input')?.focus();
  };

  const rawPlaceholder = IS_MAC ? t('menu.searchPlaceholderMac') : t('menu.searchPlaceholder');
  const placeholder = rawPlaceholder.replace(/\s*\((?:Ctrl|Cmd)\+F\)\s*$/i, '');

  return (
    <div
      className={`menu-item menu-search${query.length > 0 ? ' has-query' : ''}${isFocused ? ' is-focused' : ''}`}
      data-testid="search-box"
    >
      <SearchIcon className="search-leading-icon" size={13} />
      <input
        id="search-input"
        className="menu-search-input"
        placeholder={placeholder}
        value={query}
        onChange={handleSearchChange}
        onKeyDown={handleSearchKeyDown}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
      />
      {!query && !isFocused && (
        <kbd className="search-shortcut-hint" aria-hidden="true">
          {IS_MAC ? '⌘F' : 'Ctrl+F'}
        </kbd>
      )}
      {query && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleClear}
          className="search-clear-btn"
          aria-label={t('menu.clearSearch')}
          title={t('menu.clearSearch')}
        >
          <CloseIcon size={11} />
        </button>
      )}
    </div>
  );
});
