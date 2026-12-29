import type { ReactElement } from 'react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { APP_NAME } from '../../../shared/constants';
import { useDispatch } from '../../state/store';
import { BrandMark } from '../common/Icons';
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
    <Modal title={t('modals.about.titleWithApp', { appName: APP_NAME })} width={350}>
      {appInfo ? (
        <>
          <div className="modal-hero">
            <div className="modal-hero-badge">
              <BrandMark size={38} />
            </div>
            <div className="modal-hero-title">{appInfo.name}</div>
            <span className="modal-hero-version">v{appInfo.version}</span>
          </div>

          <div className="modal-info-card">
            <div className="modal-row">
              <label>{t('modals.about.application')}:</label>
              <span>{appInfo.name}</span>
            </div>

            <div className="modal-row">
              <label>{t('modals.about.version')}:</label>
              <span>{appInfo.version}</span>
            </div>

            <div className="modal-row">
              <label>{t('modals.about.gitCommit')}:</label>
              {appInfo.gitCommitId ? (
                <span className="hotkey-badge">{appInfo.gitCommitId}</span>
              ) : (
                <span>—</span>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="modal-info-card">{t('modals.common.loading')}</div>
      )}

      <div className="modal-description-card">
        <p style={{ margin: 0 }}>{t('modals.about.description')}</p>
      </div>

      <div className="modal-actions">
        <button
          type="button"
          className="btn-primary"
          onClick={() => dispatch({ type: 'CLOSE_MODAL' })}
        >
          {t('modals.common.close')}
        </button>
      </div>
    </Modal>
  );
}
