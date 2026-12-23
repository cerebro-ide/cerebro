// The Back and Forward of a popup in the editor (Quick Definition's, the documentation's):
// IntelliJ's Play_back and Play_forward, a triangle pointing left or right (drawn here, a claim).

const SVG = 'http://www.w3.org/2000/svg';

const TRIANGLES = { Back: 'M11 3v10L4 8z', Forward: 'M5 3v10l7-5z' };

/** A button that goes back or forward, leaving the keyboard in the editor. */
export function stepButton(label: keyof typeof TRIANGLES, run: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.className = 'cerebro-step';
  button.type = 'button';
  button.ariaLabel = label;
  button.title = label;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', TRIANGLES[label]);
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  button.append(svg);
  button.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
  button.addEventListener('click', run);
  return button;
}
