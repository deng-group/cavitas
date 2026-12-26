import type { Feature } from 'cavitas';

/** A sphere on the atom last clicked, with a slider for its size. */
export const lastClicked: Feature = {
  id: 'org.example.last-clicked',
  name: 'Last clicked',
  engineApi: '>=0.2 <0.3',
  activate(api) {
    const settings = api.settings({
      radius: { type: 'number', default: 0.8, minimum: 0.2, maximum: 3, label: 'Mark radius' },
    });
    api.on('click', (hit) => {
      if (hit?.kind !== 'atom') return void api.layers.remove('mark');
      const { site, image } = hit;
      return void api.layers.set('mark', api.shapes.spheres([{ site, image }], { radius: settings.radius, opacity: 0.4, color: '#ff8800' }));
    });
  },
};
