/** Read by `package-types.check.mjs` against the built package: what a feature's types allow, and what they refuse. */
import type { Feature, HandleEvents, Hit } from 'cavitas';

export const typed: Feature = {
  id: 'org.example.typed',
  name: 'Typed',
  engineApi: '0.2',
  fits: (run) => (run.residues?.chains.length ?? 0) > 1,
  async activate(api) {
    const { shown, radius } = api.settings({ shown: { type: 'boolean', default: true, label: 'Shown' }, radius: { type: 'number', default: 1, label: 'Radius' } });
    const on: boolean = shown.value, size: number = radius.value;
    await api.layers.set('path', api.shapes.tube([[0, 0, 0], [on ? size : 0, 1, 1]], { radius, visible: shown }));
    await api.layers.update('path', { visible: false });
    api.settings({ belt: { type: 'boolean', default: true, label: 'Belt', drawing: { title: 'Belt', note: 'A belt along the first sites.' } } });
    const belt = api.shapes.ribbon({ sites: [0, 1] }, [[0, 0, 1], [0, 0, 1]], { width: [2, 2, 2, 1] });
    const again: () => void = api.layers.follow('belt', ({ document }) => ({ shapes: document.guestIndices.length ? null : belt }));
    again();
    api.on('click', (hit: Hit | null) => hit?.kind === 'piece' && hit.layer);
    api.on('frame', (frame) => frame.toFixed());
    api.on('selection', (atoms) => atoms.map(({ site }) => site));
    const { arrays } = await api.compute('msd', { sites: [1] }, { first: 0, last: 9, progress: (done, total) => done / total });
    arrays.msd.data.length satisfies number;
    const { starts, sites } = await api.run.neighbours(0, 3, { sites: [1] }), { orders } = await api.run.bonds(0);
    (starts[sites[0]] + orders[0] + (await api.run.images(0, [1]))[0]) satisfies number;
    api.ui.Slider({ value: 1, onChange: (value) => value.toFixed(), ariaLabel: 'Size' });
    // @ts-expect-error a control that is moved says what it is called
    api.ui.Slider({ value: 1, onChange() {} });
    // @ts-expect-error a switch holds no number
    shown.value = 3;
    // @ts-expect-error an event nobody tells
    api.on('blink', () => {});
    // @ts-expect-error a setting needs its label
    api.settings({ plain: { type: 'number', default: 1 } });
  },
};
export type Time = HandleEvents['time'];

export const drawn: Feature = {
  id: 'org.example.drawn',
  name: 'Drawn',
  engineApi: '0.2',
  activate(api) {
    const { React, Row } = api.ui;
    api.layers.follow('spots', ({ document, settings }) => settings.showUnitCell ? { marks: null, waiting: document.cavities.length > 0 } : null);
    api.panel({ Page: () => React.createElement(Row, { label: 'Spots' }), item: { holds: (name) => name === 'one', Heading: ({ name }) => name, Page: () => null } });
    api.scene.subscribe(({ settings }, before) => settings.fog !== before.settings.fog && api.notice('hazed'));
    const frame: number = api.scene.frame();
    api.working('count', { said: `Frame ${frame}` });
    // @ts-expect-error a mark has a place
    api.layers.follow('nowhere', () => ({ marks: { still: [{ name: 'A' }] } }));
    // @ts-expect-error the panel has no such control
    api.ui.Knob;
  },
};
