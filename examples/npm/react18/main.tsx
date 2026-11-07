import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { CavitasStudio } from '@cavitas/react';
import { staticSource } from '@cavitas/core';

const scene = (await (await fetch('./scene/document.json')).json()).scene;
createRoot(document.querySelector('#app')!).render(createElement(CavitasStudio, {
  scene, options: { source: staticSource('./scene/') },
  style: { display: 'block', width: 640, height: 480 },
}));
