const { lstatSync, readdirSync, rmdirSync, unlinkSync } = require('node:fs')
const { join } = require('node:path')

const BUILD_INTERMEDIATE =
  /\.(?:gypi|vcxproj(?:\.(?:filters|user|filelistabsolute\.txt))?|tlog|pdb|obj|lib|exp|recipe|lastbuildstate|sln|iobj|ipdb|nativecodeanalysis\.(?:sarif|xml)|lastcodeanalysissucceeded|forge-meta)$/i

function isDirectory(path) {
  // lstat keeps dependency symlinks and Windows junctions outside the traversal.
  return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true
}

function pruneBuildDirectory(path) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name)
    if (!entry.isSymbolicLink() && entry.isDirectory()) {
      pruneBuildDirectory(child)
      if (readdirSync(child).length === 0) {
        rmdirSync(child)
      }
    } else if (entry.isFile() && BUILD_INTERMEDIATE.test(entry.name)) {
      unlinkSync(child)
    }
  }
}

function pruneFriendNativeBuildFiles(resourcesDir) {
  const nodeModules = join(resourcesDir, 'node_modules')
  if (!isDirectory(nodeModules)) {
    return
  }
  const packages = [join(nodeModules, 'node-pty')]
  for (const scope of ['@orca', '@vscode']) {
    const scopeDir = join(nodeModules, scope)
    if (isDirectory(scopeDir)) {
      for (const entry of readdirSync(scopeDir, { withFileTypes: true })) {
        if (!entry.isSymbolicLink() && entry.isDirectory()) {
          packages.push(join(scopeDir, entry.name))
        }
      }
    }
  }
  for (const packageDir of packages) {
    const buildDir = join(packageDir, 'build')
    if (isDirectory(packageDir) && isDirectory(buildDir)) {
      pruneBuildDirectory(buildDir)
    }
  }
}

module.exports = { pruneFriendNativeBuildFiles }
