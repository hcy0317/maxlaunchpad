import React, { ReactElement } from 'react';

import { useLongPressMove } from './useLongPressMove';

interface NumButtonProps {
  keyId: string;
  label: string;
  isSelected: boolean;
  isHidden?: boolean;
  onClick: (tabId: string) => void;
  onContextMenu: (e: React.MouseEvent, tabId: string) => void;
  onMoveTab?: (sourceTabId: string, targetTabId: string) => void;
}

export const NumButton = React.memo(function NumButton({
  keyId,
  label,
  isSelected,
  isHidden,
  onClick,
  onContextMenu,
  onMoveTab,
}: NumButtonProps): ReactElement {
  const { isMoveSource, handlePointerDown, consumeMoveClick } = useLongPressMove({
    kind: 'tab',
    source: keyId,
    onMove: isHidden ? undefined : onMoveTab,
  });

  return (
    <button
      type="button"
      className={`key-btn num-key-btn ${label ? 'has-label' : 'no-label'} ${isSelected ? 'selected' : ''} ${
        isMoveSource ? 'tab-move-source' : ''
      } ${isHidden ? 'hidden' : ''}`}
      data-tab-id={keyId}
      onClick={(e) => {
        if (consumeMoveClick(e)) return;
        onClick(keyId);
      }}
      onContextMenu={(e) => onContextMenu(e, keyId)}
      onPointerDown={handlePointerDown}
    >
      <span className="num-key-number">{keyId}</span>
      {label && (
        <span className="num-key-label" data-fit-text="tab">
          {label}
        </span>
      )}
    </button>
  );
});
