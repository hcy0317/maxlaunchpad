import type { ReactElement } from 'react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { APP_NAME } from '../../../shared/constants';
import { useDispatch } from '../../state/store';
import { Modal } from '../common/Modal';

interface AppInfo {
  name: string;
  version: string;
  gitCommitId: string;
}

export function AboutModal(): ReactElement {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    window.electronAPI.getAppInfo().then(setAppInfo);
  }, []);

  return (
    <Modal title={t('modals.about.titleWithApp', { appName: APP_NAME })} width={440}>
      {appInfo ? (
        <div className="about-info-card">
          <div className="modal-row">
            <label>{t('modals.about.application')}:</label>
            <span className="about-value">{appInfo.name}</span>
          </div>

          <div className="modal-row">
            <label>{t('modals.about.version')}:</label>
            <span className="about-value">{appInfo.version}</span>
          </div>

          <div className="modal-row">
            <label>{t('modals.about.gitCommit')}:</label>
            {appInfo.gitCommitId ? (
              <span className="hotkey-badge">{appInfo.gitCommitId}</span>
            ) : (
              <span className="about-value">—</span>
            )}
          </div>
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: '100%',
            fontSize: '1.2em',
            color: 'var(--text-color)',
          }}
        >
          {t('modals.common.loading')}
        </div>
      )}

      <div
        style={{
          margin: '20px 0',
          padding: '10px',
          backgroundColor: 'var(--selected-background-color)',
          borderRadius: '4px',
          fontSize: '0.9em',
          lineHeight: '1.5',
        }}
      >
        <p style={{ margin: 0 }}>{t('modals.about.description')}</p>
      </div>

      <div className="modal-actions">
        <button className="btn-primary" onClick={() => dispatch({ type: 'CLOSE_MODAL' })}>
          {t('modals.common.close')}
        </button>
      </div>
    </Modal>
  );
}
