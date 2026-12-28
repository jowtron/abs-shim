// Rhapsode's page. Loads every screen, then draws the one the address names.
import { render } from './core.js';
import './gate.js';
import './home.js';
import './library.js';
import { returned } from './connect.js';
import './podcasts.js';
import './music.js';
import './radio.js';
import './add.js';
import './apps.js';
import './people.js';
import './account.js';
import './server.js';

returned();
render();
