const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');

const config = getDefaultConfig(__dirname);

// The existing USB dev client predates native NetInfo. Never alias it in release bundles.
if (process.env.RESPONDER_USB_CLIENT === '1') {
  config.resolver.resolveRequest = (context, name, platform) => {
    if (context.dev && name === '@react-native-community/netinfo') {
      return { type: 'sourceFile', filePath: require.resolve('./lib/usbNetInfo.js') };
    }
    return context.resolveRequest(context, name, platform);
  };
}

module.exports = withNativeWind(config, { input: './global.css' });
