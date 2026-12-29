import React, { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DEFAULT_FOLDER_ICON_URL } from '../../../shared/constants';
import type { InstalledApp, KeyConfig } from '../../../shared/types';
import { getBasename, getParentDirectory } from '../../../shared/utils';
import { IS_WINDOWS } from '../../platform';
import { useDispatch } from '../../state/store';
import { Modal } from '../common/Modal';
import { InstalledAppPicker } from './InstalledAppPicker';

interface EditKeyModalProps {
  keyConfig: KeyConfig;
}

export function EditKeyModal({ keyConfig }: EditKeyModalProps) {
  const { t } = useTranslation();
  const dispatch = useDispatch();

  const [label, setLabel] = useState(keyConfig.label);
  const [filePath, setFilePath] = useState(keyConfig.filePath);
  const [args, setArgs] = useState(keyConfig.arguments ?? '');
  const [workingDirectory, setWorkingDirectory] = useState(keyConfig.workingDirectory ?? '');
  const [description, setDescription] = useState(keyConfig.description ?? '');
  const [runAsAdmin, setRunAsAdmin] = useState(keyConfig.runAsAdmin ?? false);
  const [iconPath, setIconPath] = useState(keyConfig.iconPath ?? '');

  const iconInputRef = useRef<HTMLInputElement>(null);

  const handleSelectApp = useCallback((app: InstalledApp) => {
    setLabel(app.label);
    setFilePath(app.filePath);
    setWorkingDirectory(getParentDirectory(app.filePath));
    setDescription(app.label);
    setIconPath((current) => (current === DEFAULT_FOLDER_ICON_URL ? '' : current));
  }, []);

  const applyPathSelection = async (selectedPath: string, kind: 'file' | 'folder' = 'file') => {
    if (IS_WINDOWS && selectedPath.toLowerCase().endsWith('.lnk')) {
      const shortcutInfo = await window.electronAPI.parseShortcut(selectedPath);
      if (shortcutInfo?.filePath) {
        setLabel(getBasename(shortcutInfo.filePath));
        setFilePath(shortcutInfo.filePath);
        setArgs(shortcutInfo.arguments ?? '');
        setWorkingDirectory(
          shortcutInfo.workingDirectory || getParentDirectory(shortcutInfo.filePath),
        );
        setDescription(shortcutInfo.description ?? selectedPath);
        setIconPath((current) => (current === DEFAULT_FOLDER_ICON_URL ? '' : current));
        return;
      }
    }

    setLabel(getBasename(selectedPath));
    setFilePath(selectedPath);
    setWorkingDirectory(kind === 'folder' ? selectedPath : getParentDirectory(selectedPath));
    setDescription(selectedPath);
    setIconPath((current) =>
      kind === 'folder'
        ? DEFAULT_FOLDER_ICON_URL
        : current === DEFAULT_FOLDER_ICON_URL
          ? ''
          : current,
    );
  };

  const handleSelectFile = async () => {
    const result = await window.electronAPI.selectFile(t('modals.editKey.selectFile'));
    if (!result.canceled && result.filePath) {
      await applyPathSelection(result.filePath);
    }
  };

  const handleSelectFolder = async () => {
    const result = await window.electronAPI.selectFolder(t('modals.editKey.selectFolder'));
    if (!result.canceled && result.filePath) {
      await applyPathSelection(result.filePath, 'folder');
    }
  };

  const handleSave = () => {
    const updatedKey: KeyConfig = {
      tabId: keyConfig.tabId,
      id: keyConfig.id,
      label: label.trim(),
      filePath: filePath.trim(),
    };

    // Only include optional fields if they have values
    if (args.trim()) updatedKey.arguments = args.trim();
    if (workingDirectory.trim()) updatedKey.workingDirectory = workingDirectory.trim();
    if (description.trim()) updatedKey.description = description.trim();
    if (IS_WINDOWS && runAsAdmin) updatedKey.runAsAdmin = true;
    if (iconPath.trim()) updatedKey.iconPath = iconPath.trim();

    dispatch({ type: 'UPDATE_KEY', key: updatedKey });
    dispatch({ type: 'CLOSE_MODAL' });
  };

  return (
    <Modal
      title={t('modals.editKey.titleWithKey', {
        tabId: keyConfig.tabId,
        keyId: keyConfig.id,
      })}
      width={620}
    >
      <div className="modal-row modal-row-quick-select">
        <label>{t('modals.editKey.quickSelect')}</label>
        <div className="modal-field app-picker-field">
          <InstalledAppPicker onSelect={handleSelectApp} />
        </div>
      </div>

      <div className="context-menu-separator" style={{ margin: '16px 0' }} />

      <div className="modal-row modal-row-file-actions">
        <span className="modal-row-label-spacer" aria-hidden="true" />
        <div className="file-picker-actions">
          <button type="button" onClick={() => void handleSelectFile()}>
            {t('modals.editKey.selectFile')}
          </button>
          <button type="button" onClick={() => void handleSelectFolder()}>
            {t('modals.editKey.selectFolder')}
          </button>
        </div>
      </div>

      <div className="modal-row">
        <label>{t('modals.editKey.labelRequired')}</label>
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={t('modals.editKey.labelPlaceholder')}
          autoFocus
        />
      </div>

      <div className="modal-row modal-row-path">
        <label>{t('modals.editKey.filePathRequired')}</label>
        <div className="path-picker">
          <input
            className="path-picker-input"
            type="text"
            value={filePath}
            onChange={(e) => setFilePath(e.target.value)}
            placeholder={t('modals.editKey.filePathPlaceholder')}
          />
        </div>
      </div>

      <div className="modal-row">
        <label>{t('modals.editKey.arguments')}</label>
        <input
          type="text"
          value={args}
          onChange={(e) => setArgs(e.target.value)}
          placeholder={t('modals.editKey.argumentsPlaceholder')}
        />
      </div>

      <div className="modal-row">
        <label>{t('modals.editKey.workingDirectory')}</label>
        <input
          type="text"
          value={workingDirectory}
          onChange={(e) => setWorkingDirectory(e.target.value)}
          placeholder={t('modals.editKey.workingDirectoryPlaceholder')}
        />
      </div>

      <div className="modal-row">
        <label>{t('modals.editKey.description')}</label>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t('modals.editKey.descriptionPlaceholder')}
        />
      </div>

      {IS_WINDOWS && (
        <div className="modal-row">
          <label>{t('modals.editKey.runAsAdmin')}</label>
          <input
            type="checkbox"
            checked={runAsAdmin}
            onChange={(e) => setRunAsAdmin(e.target.checked)}
          />
          <span className="modal-inline-hint">{t('modals.editKey.runAsAdminWarning')}</span>
        </div>
      )}

      <div className="modal-row">
        <label>{t('modals.editKey.iconPath')}</label>
        <div className="path-picker icon-path-picker">
          <input
            className="path-picker-input"
            type="text"
            value={iconPath}
            onChange={(e) => setIconPath(e.target.value)}
            placeholder={t('modals.editKey.iconPathPlaceholder')}
          />
          <input
            ref={iconInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                setIconPath(file.path);
              }
              e.target.value = '';
            }}
          />
          <button type="button" onClick={() => iconInputRef.current?.click()}>
            {t('modals.editKey.browse')}
          </button>
        </div>
      </div>

      <div className="modal-actions">
        <button
          type="button"
          className="btn-primary"
          onClick={handleSave}
          disabled={!label.trim() || !filePath.trim()}
        >
          {t('modals.common.save')}
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => dispatch({ type: 'CLOSE_MODAL' })}
        >
          {t('modals.common.cancel')}
        </button>
      </div>
    </Modal>
  );
}
