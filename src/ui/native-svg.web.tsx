// Web twin of native-svg.tsx. Every caller picks its own plain <svg> branch when Platform.OS === 'web', so these
// are never rendered; they only keep react-native-svg out of the web bundle. Keep the export names in step with
// native-svg.tsx.
function Unused(): null {
  return null;
}

export default Unused;
export const Circle = Unused;
export const Line = Unused;
export const Path = Unused;
export const Polyline = Unused;
