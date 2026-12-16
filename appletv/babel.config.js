// The website's code reads its build settings from import.meta.env (Vite); here they're filled in as it's built.
const SITE = process.env.PLEXIFY_SITE || 'https://www.tvwebplayer.com';
const ENV = { VITE_API_BASE: SITE };

const viteEnv = ({ types: t }) => ({
    visitor: {
        MemberExpression(path) {
            const { object, property } = path.node;
            if (!t.isMemberExpression(object) || !t.isMetaProperty(object.object) || object.property.name !== 'env') return;
            path.replaceWith(t.valueToNode(ENV[property.name]));
        },
    },
});

module.exports = (api) => {
    api.cache(true);
    return { presets: ['babel-preset-expo'], plugins: [viteEnv] };
};
