import type { ChangeEvent, ReactElement } from 'react';
import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface SystemFontPickerProps {
  value: string;
  onChange: (fontFamily: string) => void;
}

export const SystemFontPicker = memo(function SystemFontPicker({
  value,
  onChange,
}: SystemFontPickerProps): ReactElement {
  const { t } = useTranslation();
  const [availableFonts, setAvailableFonts] = useState<string[]>([]);
  const [fontLoadState, setFontLoadState] = useState<'loading' | 'ready' | 'empty' | 'error'>(
    'loading',
  );

  useEffect(() => {
    let cancelled = false;

    async function loadFonts() {
      setFontLoadState('loading');
      try {
        const { fonts } = await window.electronAPI.listSystemFonts();
        if (cancelled) return;
        const sortedFonts = [...new Set(fonts.map((font) => font.trim()).filter(Boolean))].sort(
          (a, b) => a.localeCompare(b),
        );
        setAvailableFonts(sortedFonts);
        setFontLoadState(sortedFonts.length > 0 ? 'ready' : 'empty');
      } catch {
        if (!cancelled) {
          setAvailableFonts([]);
          setFontLoadState('error');
        }
      }
    }

    void loadFonts();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleChange = (e: ChangeEvent<HTMLSelectElement>) => {
    onChange(e.target.value);
  };

  return (
    <div className="modal-row modal-row-font">
      <label htmlFor="system-font-family">{t('modals.options.font')}:</label>
      <div className="modal-field">
        <select
          id="system-font-family"
          value={value}
          onChange={handleChange}
          disabled={fontLoadState === 'loading'}
          aria-describedby={fontLoadState === 'ready' ? undefined : 'system-font-status'}
          style={value ? { fontFamily: value } : undefined}
        >
          <option value="">{t('modals.options.fontSystem')}</option>
          {value && !availableFonts.includes(value) && <option value={value}>{value}</option>}
          {availableFonts.map((font) => (
            <option key={font} value={font} style={{ fontFamily: font }}>
              {font}
            </option>
          ))}
        </select>
        {fontLoadState === 'loading' && (
          <span id="system-font-status" className="modal-field-status" role="status">
            {t('modals.options.fontLoading')}
          </span>
        )}
        {fontLoadState === 'empty' && (
          <span id="system-font-status" className="modal-field-status" role="status">
            {t('modals.options.fontEmpty')}
          </span>
        )}
        {fontLoadState === 'error' && (
          <span id="system-font-status" className="modal-field-status error" role="alert">
            {t('modals.options.fontLoadFailed')}
          </span>
        )}
      </div>
    </div>
  );
});
