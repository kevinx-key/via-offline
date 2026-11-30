import React, {useEffect, useMemo, useRef, useState} from 'react';
import styled from 'styled-components';
import {Link, useLocation} from 'wouter';
import PANES from '../../utils/pane-config';
import {useAppSelector} from 'src/store/hooks';
import {
  getGlobalCaptureEnabled,
  getShowConsoleTab,
  getShowDesignTab,
} from 'src/store/settingsSlice';
import {FontAwesomeIcon} from '@fortawesome/react-fontawesome';
import {
  faCircle,
  faMinus,
  faSquare,
  faClone,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import {nativeBridge} from 'src/utils/native';
import {ErrorLink, ErrorsPaneConfig} from '../panes/errors';
import {ExternalLinks} from './external-links';
import {useTranslation} from 'react-i18next';
import {LanguageSelect} from './language-select';
import {BuildBadge} from './build-badge';
import {ThemeToggle} from './theme-toggle';
import {DeviceMenu} from './device-menu';

const Bar = styled.header`
  width: 100%;
  height: 58px;
  flex: none;
  padding: 0 14px;
  border-bottom: 1px solid var(--border_color_cell);
  background: var(--bg_outside-accent);
  display: flex;
  align-items: center;
  gap: 14px;
  position: relative;
  z-index: 30;
  box-sizing: border-box;
  -webkit-app-region: drag;
  user-select: none;
`;

const Left = styled.div`
  display: flex;
  align-items: center;
  flex: none;
  min-width: 0;
  -webkit-app-region: drag;

  @media (max-width: 1200px) {
    .badge-sub {
      display: none;
    }
  }
`;

const Nav = styled.nav`
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  overflow: hidden;
  -webkit-app-region: drag;

  > * {
    -webkit-app-region: no-drag;
  }
`;

const NavItem = styled.div<{$selected?: boolean; $disabled?: boolean}>`
  height: 38px;
  padding: 0 12px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  cursor: ${(p) => (p.$disabled ? 'not-allowed' : 'pointer')};
  opacity: ${(p) => (p.$disabled ? 0.35 : 1)};
  color: ${(p) =>
    p.$selected && !p.$disabled ? 'var(--color_accent)' : 'var(--color_label)'};
  background: ${(p) =>
    p.$selected && !p.$disabled ? 'var(--bg_accent-soft)' : 'transparent'};
  border: 1px solid
    ${(p) =>
      p.$selected && !p.$disabled ? 'var(--border_accent-soft)' : 'transparent'};
  transition: all 0.16s ease;
  white-space: nowrap;
  flex: none;

  svg {
    font-size: 14px;
    opacity: ${(p) => (p.$selected && !p.$disabled ? 1 : 0.85)};
  }

  .label {
    font-size: 12.5px;
    font-weight: ${(p) => (p.$selected && !p.$disabled ? 600 : 500)};
    letter-spacing: 0.01em;
  }

  &:hover {
    color: ${(p) => (p.$disabled ? 'var(--color_label)' : 'var(--color_accent)')};
    background: ${(p) =>
      p.$disabled ? 'transparent' : 'var(--bg_accent-soft)'};
  }

  @media (max-width: 1120px) {
    padding: 0 9px;
    .label {
      display: none;
    }
  }
`;

const Right = styled.div`
  display: flex;
  align-items: center;
  gap: 5px;
  flex: none;
  -webkit-app-region: drag;

  > * {
    -webkit-app-region: no-drag;
  }
`;

const WindowControls = styled.div`
  display: flex;
  align-items: stretch;
  align-self: stretch;
  margin: 0 -14px 0 4px;
  -webkit-app-region: no-drag;
`;

const WindowButton = styled.button<{$close?: boolean}>`
  width: 44px;
  border: none;
  background: transparent;
  color: var(--color_label);
  font-size: 10px;
  display: grid;
  place-items: center;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;

  &:hover {
    background: ${(p) =>
      p.$close ? '#e81123' : 'var(--bg_control)'};
    color: ${(p) => (p.$close ? '#fff' : 'var(--color_label-highlighted)')};
  }
`;

const CapturePill = styled.button`
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid var(--color_danger);
  background: var(--bg_danger-soft);
  color: var(--color_danger);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.02em;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;

  svg {
    font-size: 7px;
    animation: capture-pulse 1.2s ease-in-out infinite;
  }

  @keyframes capture-pulse {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.25;
    }
  }
`;

const {DEBUG_PROD, MODE, DEV} = import.meta.env;
/**
 * 无 WebHID 时点了灰掉的页签 → 这条提示。
 * 不跳页、不弹阻塞式对话框，4.5 秒自己消失。
 */
const HidHintBar = styled.div`
  width: 100%;
  flex: none;
  padding: 9px 16px;
  font-size: 12.5px;
  line-height: 1.45;
  text-align: center;
  background: var(--bg_accent-soft);
  color: var(--color_accent);
  border-bottom: 1px solid var(--border_accent-soft);
  z-index: 29;
`;

const showDebugPane = MODE === 'development' || DEBUG_PROD === 'true' || DEV;

export const UnconnectedGlobalMenu = ({
  hasHIDSupport = true,
}: {
  hasHIDSupport?: boolean;
}) => {
  const {t} = useTranslation();
  const showDesignTab = useAppSelector(getShowDesignTab);
  const showConsoleTab = useAppSelector(getShowConsoleTab);
  const captureEnabled = useAppSelector(getGlobalCaptureEnabled);
  const [location, setLocation] = useLocation();
  const [maximized, setMaximized] = useState(false);
  const [showHidHint, setShowHidHint] = useState(false);
  const hidHintTimer = useRef<any>(null);
  const bridge = nativeBridge;

  useEffect(() => {
    return () => {
      if (hidHintTimer.current) clearTimeout(hidHintTimer.current);
    };
  }, []);

  const warnNoHID = () => {
    setShowHidHint(true);
    if (hidHintTimer.current) clearTimeout(hidHintTimer.current);
    hidHintTimer.current = setTimeout(() => setShowHidHint(false), 4500);
  };

  useEffect(() => {
    if (!bridge) return;
    bridge.isWindowMaximized().then((result) => {
      setMaximized(!!result.maximized);
    });
    return bridge.onWindowMaximizedChange((value) => {
      setMaximized(!!value);
    });
  }, [bridge]);

  const Panes = useMemo(() => {
    return PANES.filter((pane) => pane.key !== ErrorsPaneConfig.key).map(
      (pane) => {
        if (pane.key === 'design' && !showDesignTab) return null;
        if (pane.key === 'console' && !showConsoleTab) return null;
        if (pane.key === 'debug' && !showDebugPane) return null;

        /**
         * 没有 WebHID 时：改键 / HID 控制台这两页需要真机通信，灰掉。
         * 点它不跳转，只弹一条提示——用户仍能用测试页和配列设计页。
         */
        const needsDevice = pane.key === 'default' || pane.key === 'console';
        if (!hasHIDSupport && needsDevice) {
          return (
            <NavItem key={pane.key} $disabled onClick={warnNoHID}>
              <FontAwesomeIcon icon={pane.icon} />
              <span className="label">{t(pane.title)}</span>
            </NavItem>
          );
        }

        return (
          <Link key={pane.key} to={pane.path}>
            <NavItem $selected={pane.path === location}>
              <FontAwesomeIcon icon={pane.icon} />
              <span className="label">{t(pane.title)}</span>
            </NavItem>
          </Link>
        );
      },
    );
  }, [location, showConsoleTab, showDesignTab, t, hasHIDSupport]);

  const noHidHint = (navigator.language || '').toLowerCase().startsWith('zh')
    ? '当前设备不支持 WebHID，改键功能不可用。用 Chrome 或 Edge 打开这个网址才能改键；这个页面里的「Key Tester」仍然可以测按键。'
    : 'This device does not support WebHID, so remapping is unavailable. Open this URL in Chrome or Edge to remap. The Key Tester tab still works here.';

  return (
    <>
    <Bar
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest('button, a, input')) return;
        if (bridge) bridge.toggleMaximizeWindow();
      }}
    >
      <Left>
        <BuildBadge />
      </Left>
      <Nav>{Panes}</Nav>
      <Right>
        {captureEnabled && (
          <CapturePill
            onClick={() => setLocation('/test')}
            title={t('Global interception is active')}
          >
            <FontAwesomeIcon icon={faCircle} />
            {t('CAPTURING')}
          </CapturePill>
        )}
        <ErrorLink />
        <ThemeToggle />
        <DeviceMenu />
        <LanguageSelect />
        <ExternalLinks />
        {bridge && (
          <WindowControls>
            <WindowButton
              onClick={() => bridge.minimizeWindow()}
              title={t('Minimize')}
            >
              <FontAwesomeIcon icon={faMinus} />
            </WindowButton>
            <WindowButton
              onClick={() => bridge.toggleMaximizeWindow()}
              title={maximized ? t('Restore') : t('Maximize')}
            >
              <FontAwesomeIcon icon={maximized ? faClone : faSquare} />
            </WindowButton>
            <WindowButton
              $close
              onClick={() => bridge.closeWindow()}
              title={t('Close')}
            >
              <FontAwesomeIcon icon={faXmark} />
            </WindowButton>
          </WindowControls>
        )}
      </Right>
    </Bar>
      {showHidHint && <HidHintBar onClick={() => setShowHidHint(false)}>{noHidHint}</HidHintBar>}
    </>
  );
};
