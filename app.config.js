const baseConfig = require('./app.json');

/**
 * Permet d'installer "AyaFlow" (autonome) et "AyaFlow Dev" (build de développement)
 * côte à côte sur le même téléphone Android sans qu'ils s'écrasent.
 */
module.exports = () => {
  const isDevVariant = process.env.APP_VARIANT === 'development';
  const expo = baseConfig.expo;

  if (!isDevVariant) {
    return expo;
  }

  return {
    ...expo,
    name: 'AyaFlow Dev',
    android: {
      ...expo.android,
      package: 'com.ayaflow.app.dev',
    },
  };
};
