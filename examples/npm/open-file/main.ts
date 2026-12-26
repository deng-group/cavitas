import { mount } from 'cavitas';
import { open } from 'cavitas/io';

const said = document.querySelector('#said')!, host = document.querySelector<HTMLElement>('#viewer')!;
let close = () => {};
async function show(dropped: File) {
  const file = await open(await dropped.arrayBuffer(), dropped.name);
  close();
  const viewer = mount(host, file.scene, file);
  close = () => { viewer.dispose(); file.close(); };
  said.textContent = dropped.name;
}
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => { event.preventDefault(); show(event.dataTransfer!.files[0]).catch((error) => { said.textContent = error.message; }); });
