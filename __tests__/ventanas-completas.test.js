// Las ventanas largas sin centrar no se salen por el pie de la pantalla.
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8').replace(/\r\n/g, '\n');

test('las ventanas sin centrar miden lo que cabe en su marco', () => {
  const general = css.indexOf('.modal-dialog-scrollable .modal-content,');
  const ajuste = css.indexOf('.modal-dialog-scrollable:not(.modal-dialog-centered) .modal-content {\n   max-height: min(100%, 100dvh);');
  expect(general).toBeGreaterThan(0);
  expect(ajuste).toBeGreaterThan(general);
});

test('en el teléfono, las de pantalla completa van sin margen', () => {
  const margen = css.indexOf('.modal-dialog.modal-xl:not(.modal-fullscreen) {\n      margin: .35rem;');
  const completa = css.indexOf('.modal-dialog.modal-dialog-scrollable[class*="modal-fullscreen-"] {\n      margin: 0;');
  expect(margen).toBeGreaterThan(0);
  expect(completa).toBeGreaterThan(margen);
});
