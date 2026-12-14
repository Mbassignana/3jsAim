/**
 * Entry point for 3jsAim: Tactical Strike
 */

import './styles.css';
import { CSGame } from './CSGame.js';

window.addEventListener('DOMContentLoaded', () => {
  new CSGame();
});
