// Files esbuild bundles as text (build.mjs: loader '.ps1': 'text').
declare module '*.ps1' { const text: string; export default text; }
