import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.yggdrasil.personalos',
  appName: 'Yggdrasil',
  webDir: 'dist',
  backgroundColor: '#0D0D10',
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false
  }
};

export default config;
