// 是不是「裝起來的 app」：獨立視窗或手機主畫面打開時只給四區；用瀏覽器開網站維持完整畫面
import { store } from '../../shared/auth/store';
import { isInstalled } from '../../shared/pwa';

const KEY = 'aigile-app';

/** ?app=1 在一般瀏覽器裡試用 app 畫面（會記住），?app=0 切回網站 */
function read() {
  const asked = new URLSearchParams(location.search).get('app');
  if (asked === '1') store.set(KEY, '1');
  if (asked === '0') store.del(KEY);
  return store.get(KEY) === '1' || isInstalled();
}

export const APP_MODE = read();

/** 這次是點通知開起來的 */
export const FROM_PUSH = new URLSearchParams(location.search).get('from') === 'push';
