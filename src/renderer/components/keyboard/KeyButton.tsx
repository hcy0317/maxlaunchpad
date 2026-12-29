import React, { DragEvent, ReactElement, useState } from 'react';

import type { KeyConfig } from '../../../shared/types';
import { getBasename, getParentDirectory } from '../../../shared/utils';
import { useIcon } from '../../hooks/useIcon';
import { IS_WINDOWS } from '../../platform';
import type { KeyMoveLocation } from '../../state/store';
import { useDispatch } from '../../state/store';
import { useLongPressMove } from './useLongPressMove';

interface KeyButtonProps {
  keyId: string;
  tabId: string;
  keyConfig: KeyConfig | undefined;
  onClick: (key: KeyConfig) => void;
  onContextMenu: (
    e: React.MouseEvent,
    tabId: string,
    keyId: string,
    key: KeyConfig | undefined,
  ) => void;
  isHidden?: boolean;
  isSearchMatch?: boolean;
  hideIcon?: boolean;
  hideText?: boolean;
  onMoveKey?: (source: KeyMoveLocation, target: KeyMoveLocation) => void;
  onEdit?: (tabId: string, keyId: string, key: KeyConfig | undefined) => void;
}

export const KeyButton = React.memo(function KeyButton({
  keyId,
  tabId,
  keyConfig,
  onClick,
  onContextMenu,
  isHidden,
  isSearchMatch,
  hideIcon,
  hideText,
  onMoveKey,
  onEdit,
}: KeyButtonProps): ReactElement {
  const dispatch = useDispatch();
  const [isDragOver, setIsDragOver] = useState(false);
  const filePath = keyConfig?.filePath;
  const isConfigured = Boolean(filePath);
  const { isMoveSource, handlePointerDown, consumeMoveClick } = useLongPressMove({
    kind: 'key',
    source: { tabId, keyId },
    onMove: filePath && !isHidden ? onMoveKey : undefined,
  });
  const label = keyConfig?.label || '';
  const description = keyConfig?.description || '';
  const tooltip = description ? `${label} - ${description}` : label;

  const icon = useIcon(keyConfig, Boolean(filePath) && !hideIcon && !isHidden);
  const shouldHideIcon = Boolean(hideIcon);
  const shouldHideText = Boolean(hideText);

  const className = [
    'key-btn',
    isConfigured ? 'is-configured' : 'is-empty',
    isSearchMatch ? 'search-match' : '',
    isDragOver ? 'drag-over' : '',
    isMoveSource ? 'move-source' : '',
    isHidden ? 'hidden' : '',
    shouldHideIcon ? 'icons-hidden' : '',
    shouldHideText ? 'text-hidden' : '',
    shouldHideIcon && !shouldHideText ? 'text-only' : '',
    shouldHideText && !shouldHideIcon ? 'icon-only' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const handleDragOver = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = async (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    setIsDragOver(false);

    const files = e.dataTransfer.files;
    if (files.length === 0) return;

    const file = files[0];
    const droppedPath = file.path;

    if (!droppedPath) return;

    if (IS_WINDOWS && droppedPath.toLowerCase().endsWith('.lnk')) {
      const shortcutInfo = await window.electronAPI.parseShortcut(droppedPath);
      if (shortcutInfo && shortcutInfo.filePath) {
        const workingDirectory =
          shortcutInfo.workingDirectory || getParentDirectory(shortcutInfo.filePath);
        const newKeyConfig: KeyConfig = {
          tabId,
          id: keyId,
          label: getBasename(shortcutInfo.filePath),
          filePath: shortcutInfo.filePath,
          arguments: shortcutInfo.arguments,
          workingDirectory,
          description: shortcutInfo.description, // Original .lnk path
        };
        dispatch({ type: 'UPDATE_KEY', key: newKeyConfig });
        return;
      }
      // If parsing failed, fall through to use .lnk path directly
    }

    const newKeyConfig: KeyConfig = {
      tabId,
      id: keyId,
      label: getBasename(droppedPath),
      filePath: droppedPath,
      workingDirectory: getParentDirectory(droppedPath),
      description: droppedPath,
    };

    dispatch({ type: 'UPDATE_KEY', key: newKeyConfig });
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (consumeMoveClick(e) || e.detail > 1) return;
    if (keyConfig?.filePath) {
      onClick(keyConfig);
      window.dispatchEvent(new CustomEvent('ml:key-launch', { detail: { tabId, keyId } }));
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    onEdit?.(tabId, keyId, keyConfig);
  };

  return (
    <button
      type="button"
      className={className}
      title={tooltip}
      data-key-id={keyId}
      data-tab-id={tabId}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onContextMenu={(e) => onContextMenu(e, tabId, keyId, keyConfig)}
      onPointerDown={handlePointerDown}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <span className="key-btn-key">{keyId}</span>
      {filePath && (
        <>
          {icon && (
            <span className={`key-btn-icon-slot${shouldHideIcon ? ' content-hidden' : ''}`}>
              <img className="key-btn-icon" src={icon} alt="" />
            </span>
          )}
          {label && (
            <span className={`key-btn-text-slot${shouldHideText ? ' content-hidden' : ''}`}>
              <span className="key-btn-text" data-fit-text="key">
                {label}
              </span>
            </span>
          )}
        </>
      )}
    </button>
  );
});
