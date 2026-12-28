import { wireShare } from './share.js';
wireShare(document.getElementById('share'), () => location.origin + location.pathname);
