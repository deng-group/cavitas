import { defineCavitasStudio } from 'cavitas';
import { staticSource } from 'cavitas/core';
import { lastClicked } from './feature';

async function main() {
  defineCavitasStudio();
  const scene = (await (await fetch('./scene/document.json')).json()).scene;
  const viewer = document.createElement('cavitas-studio');
  viewer.style.cssText = 'display:block;width:640px;height:480px';
  viewer.options = { source: staticSource('./scene/'), features: [lastClicked] };
  viewer.scene = scene;
  document.querySelector('#app')!.append(viewer);
  await viewer.handle!.ready;
  document.body.dataset.ready = '';
}
void main();
