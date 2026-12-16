/**
 * Adds AetherEngine, the video player, to the generated Xcode project. It's a Swift package, which the
 * PlexifyTV pod can't depend on, so the app has it, and so is the Swift file that uses it.
 */
const fs = require('fs');
const path = require('path');
const { IOSConfig, withDangerousMod, withXcodeProject } = require('expo/config-plugins');

const URL = 'https://github.com/superuser404notfound/AetherEngine';
const VERSION = '7.83.1';
const FILE = 'AetherPlayback.swift';

const withFile = (config) => withDangerousMod(config, ['ios', (c) => {
    const { projectRoot, platformProjectRoot } = c.modRequest;
    const folder = path.join(platformProjectRoot, IOSConfig.XcodeUtils.getProjectName(projectRoot));
    fs.copyFileSync(path.join(projectRoot, 'modules/plexify-tv/app', FILE), path.join(folder, FILE));
    return c;
}]);

const withPackage = (config) => withXcodeProject(config, (c) => {
    const project = c.modResults;
    const { objects } = project.hash.project;
    const name = IOSConfig.XcodeUtils.getProjectName(c.modRequest.projectRoot);
    const filepath = `${name}/${FILE}`;
    if (!project.hasFile(filepath)) IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath, groupName: name, project });

    if (Object.values(objects.XCRemoteSwiftPackageReference || {}).some((p) => p.repositoryURL?.includes(URL))) return c;
    const add = (type, comment, value) => {
        const id = project.generateUuid();
        objects[type] = objects[type] || {};
        objects[type][id] = { isa: type, ...value };
        objects[type][`${id}_comment`] = comment;
        return { value: id, comment };
    };
    const reference = add('XCRemoteSwiftPackageReference', 'XCRemoteSwiftPackageReference "AetherEngine"', {
        repositoryURL: `"${URL}"`, requirement: { kind: 'exactVersion', version: VERSION },
    });
    const product = add('XCSwiftPackageProductDependency', 'AetherEngine', { package: reference.value, package_comment: reference.comment, productName: 'AetherEngine' });
    const build = add('PBXBuildFile', 'AetherEngine in Frameworks', { productRef: product.value, productRef_comment: product.comment });

    const root = project.getFirstProject().firstProject;
    root.packageReferences = [...(root.packageReferences || []), reference];
    const target = project.getFirstTarget();
    target.firstTarget.packageProductDependencies = [...(target.firstTarget.packageProductDependencies || []), product];
    project.pbxFrameworksBuildPhaseObj(target.uuid).files.push(build);
    return c;
});

module.exports = (config) => withPackage(withFile(config));
