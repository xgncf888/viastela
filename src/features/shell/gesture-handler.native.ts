// Native only: React Navigation wants this imported before anything else renders.
// The web build has its own gesture-handler.ts that does nothing, so reanimated stays out of the first load.
import 'react-native-gesture-handler';
