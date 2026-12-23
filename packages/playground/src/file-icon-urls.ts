// The file type icons' addresses, by their path from here (`file-icons.tsx` draws them). Not in a
// file with JSX: Vite's scan for dependencies compiles a file that has `import.meta.glob` with
// React's JSX, whatever the project's is, and fails where React isn't installed. Tests then ran while
// their dependencies were still being bundled, and some files' pages didn't load (measured in CI).
export const URLS = import.meta.glob<string>('./file-icons/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
});
