import { defineCavitasStudio } from '@cavitas/studio';
import { staticSource } from '@cavitas/core';

async function main() {
  defineCavitasStudio();
  const scene = (await (await fetch('./scene/document.json')).json()).scene;
  const viewer = document.createElement('cavitas-studio');
  viewer.style.cssText = 'display:block;width:640px;height:480px';
  viewer.options = { source: staticSource('./scene/') };
  viewer.scene = scene;
  document.querySelector('#app')!.append(viewer);
  await viewer.handle!.ready;
  document.body.dataset.ready = '';
}
void main();
