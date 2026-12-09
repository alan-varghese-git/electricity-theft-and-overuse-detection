import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.enerstryx.app',
  appName: 'ENER STRYX',
  webDir: 'dist',
  backgroundColor: '#060517',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#060517',
    allowMixedContent: false,
  },
};

export default config;
