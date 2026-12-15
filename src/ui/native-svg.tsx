// The only place the app imports react-native-svg. iOS and Android draw their icons and charts through it; the web
// build resolves native-svg.web.tsx instead (empty components), because web draws plain <svg> elements itself and
// would otherwise download ~12 KB (brotli) of react-native-svg on /login for code it never runs.
export { default, Circle, Line, Path, Polyline } from 'react-native-svg';
