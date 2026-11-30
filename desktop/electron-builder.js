'use strict';
// Configurazione dei pacchetti. La versione arriva da APP_VERSION in src/app.js (nessuna copia da aggiornare a mano).
const { appVersion } = require('./scripts/version');

module.exports = {
  appId: 'com.rullo.app',
  productName: 'Rullo',
  copyright: 'Rullo',
  extraMetadata: { version: appVersion() },
  directories: { output: 'dist', buildResources: 'build' },
  files: ['main.js', 'preload.js', 'picker-preload.js', 'picker.html', 'appfiles.js', 'app/**/*', 'package.json'],
  asar: true,
  publish: [{ provider: 'github', owner: 'pier-car', repo: 'rullo' }],

  // Windows: installazione per singolo utente, senza diritti di amministratore
  win: {
    icon: 'build/icon.ico',
    target: [{ target: 'nsis', arch: ['x64'] }, { target: 'portable', arch: ['x64'] }],
    requestedExecutionLevel: 'asInvoker'
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    allowElevation: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Rullo',
    runAfterFinish: true,
    deleteAppDataOnUninstall: false,
    artifactName: 'Rullo-Setup-${version}.exe'
  },
  portable: { artifactName: 'Rullo-${version}-portable.exe' },

  // Mac: nessun certificato. Firma "ad hoc" (senza identità): serve perché i Mac con processore Apple avviino l'app.
  mac: {
    icon: 'build/icon.icns',
    category: 'public.app-category.sports',
    target: [{ target: 'dmg', arch: ['arm64', 'x64'] }, { target: 'zip', arch: ['arm64', 'x64'] }],
    identity: '-',
    hardenedRuntime: false,
    gatekeeperAssess: false,
    extendInfo: {
      NSBluetoothAlwaysUsageDescription: 'Rullo usa il Bluetooth per collegarsi al rullo, alla fascia cardio e al sensore di cadenza.',
      NSBluetoothPeripheralUsageDescription: 'Rullo usa il Bluetooth per collegarsi al rullo, alla fascia cardio e al sensore di cadenza.'
    },
    artifactName: 'Rullo-${version}-mac-${arch}.${ext}'
  }
};
