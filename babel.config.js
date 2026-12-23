module.exports = function (api) {
  api.cache(true);
  const plugins = ['@babel/plugin-transform-class-static-block'];

  plugins.push('react-native-worklets/plugin');

  return {
    presets: [['babel-preset-expo', { jsxImportSource: 'nativewind' }], 'nativewind/babel'],

    plugins,
  };
};
