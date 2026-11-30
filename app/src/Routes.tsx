import {UnconnectedGlobalMenu} from './components/menus/global';
import {Route} from 'wouter';
import PANES from './utils/pane-config';
import {Home} from './components/Home';
import {createGlobalStyle} from 'styled-components';
import {CanvasRouter as CanvasRouter3D} from './components/three-fiber/canvas-router';
import {CanvasRouter as CanvasRouter2D} from './components/two-string/canvas-router';
import {TestContext} from './components/panes/test';
import {useEffect, useMemo, useState} from 'react';
import {OVERRIDE_HID_CHECK} from './utils/override';
import {useAppSelector} from './store/hooks';
import {getRenderMode, getShowConsoleTab} from './store/settingsSlice';
import {useLocation} from 'wouter';
import {HIDConsole} from './components/panes/hid-console';
import styled from 'styled-components';

const GlobalStyle = createGlobalStyle`
  *:focus {
    outline: none;
  }
`;

const PersistentPane = styled.div<{$active: boolean}>`
  display: ${({$active}) => ($active ? 'flex' : 'none')};
  flex: 1;
  min-height: 0;
`;

export default () => {
  const hasHIDSupport = 'hid' in navigator || OVERRIDE_HID_CHECK;

  const renderMode = useAppSelector(getRenderMode);
  const showConsoleTab = useAppSelector(getShowConsoleTab);
  const [location, setLocation] = useLocation();
  const RouteComponents = useMemo(
    () =>
      PANES.filter((pane) => pane.key !== 'console').map((pane) => {
        return (
          <Route component={pane.component} key={pane.key} path={pane.path} />
        );
      }),
    [],
  );

  const CanvasRouter = renderMode === '2D' ? CanvasRouter2D : CanvasRouter3D;
  const testContextState = useState({clearTestKeys: () => {}});

  /**
   * 没有 WebHID 时（Safari / Firefox / iPad）：改键页读不到设备，进去也是空白。
   * 直接把用户放到 Key Tester —— 测按键不需要和设备通信，到这里就能用。
   * 其他页签（Design / Settings）照常；只有需要设备的那两页在菜单里灰掉。
   */
  useEffect(() => {
    if (!hasHIDSupport && (location === '/' || location === '/console')) {
      setLocation('/test');
    }
  }, [hasHIDSupport, location]);

  return (
    <>
        <TestContext.Provider value={testContextState}>
          <GlobalStyle />
          <UnconnectedGlobalMenu hasHIDSupport={hasHIDSupport} />
          <CanvasRouter />

          <Home hasHIDSupport={hasHIDSupport}>
            {RouteComponents}
            {showConsoleTab && (
              <PersistentPane $active={location === '/console'}>
                <HIDConsole isActive={location === '/console'} />
              </PersistentPane>
            )}
          </Home>
        </TestContext.Provider>
    </>
  );
};
