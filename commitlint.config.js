// Commit messages follow Conventional Commits with the types of the Angular convention:
// build, chore, ci, docs, feat, fix, perf, refactor, revert, style, test.
export default {
  extends: ["@commitlint/config-conventional"],
  // Dependabot writes its own message bodies, which contain long lines. Only its updates are left out:
  // the header uses the "ci" prefix set in .github/dependabot.yml, and the message carries its sign-off.
  // A sign-off line alone does not turn the check off.
  ignores: [(message) => /^ci(\([\w-]+\))?: bump \S/.test(message) && /^Signed-off-by: dependabot\[bot\] </m.test(message)],
};
