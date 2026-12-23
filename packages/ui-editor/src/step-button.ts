// A button of a popup in the editor, drawn as its icon; and Back and Forward (Quick Definition's, the
// documentation's): IntelliJ's Play_back and Play_forward, a triangle pointing left or right (drawn
// here, a claim).

const SVG = 'http://www.w3.org/2000/svg';

const TRIANGLES = { Back: 'M11 3v10L4 8z', Forward: 'M5 3v10l7-5z' };

/** A button that goes back or forward. */
export function stepButton(label: keyof typeof TRIANGLES, run: () => void): HTMLButtonElement {
  const button = popupButton(label, TRIANGLES[label], run);
  button.classList.add('cerebro-step--filled');
  return button;
}

/** A button with an icon, a path of lines in 16 by 16, leaving the keyboard in the editor. */
export function popupButton(label: string, icon: string, run: () => void): HTMLButtonElement {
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
  path.setAttribute('d', icon);
  svg.append(path);
  button.append(svg);
  button.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
  button.addEventListener('click', run);
  return button;
}
