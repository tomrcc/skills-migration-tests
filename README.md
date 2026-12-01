# Migration tests

Runs rounds that test the CloudCannon agent skills by migrating real sites. Each unmigrated site sits at `sites/<ssg>/<site>/`, using the same SSG names as the skills' `migrate-to-cloudcannon/<ssg>/` folders. `sites.yml` lists every site with what it covers and where it came from.

Nobody migrates in `sites/`. A round copies the sites it needs into `rounds/<date>/`, which is gitignored and deleted when the round is over, so `sites/` only changes when a site is added or removed.

## Preparing a round

1. Pull the latest of this repo and `agent-skills`. Check out whatever `agent-skills` branch the round tests.
2. Right before starting the orchestrator, run `node scripts/prepare-round.mjs`, so `round.json` records the skills the round actually uses. By default it takes every SSG in `sites.yml` that has a matching `migrate-to-cloudcannon/<ssg>/` in the skills, and for each picks one random non-Bookshop site plus one Bookshop site. Narrow it with `--ssg astro,sveltekit`, or name sites with `--sites astro/astrowind,astro/astroplate`.

   Each site lands in `rounds/<date>/<ssg>/<site>/` as its own git repo with one base commit, so `git diff` shows everything the migration changed. `round.json` records the sites commit, the `agent-skills` commit and branch, and the chosen sites.

When a round tests a framework file (`cloudcannon-visual-editing/<framework>/`), add the sites whose `frameworks` field in `sites.yml` lists that framework, alongside its own SSG's sites.

## Starting a round

The user's prompt points the orchestrator at `agent-skills` and the round folder. Test whatever `agent-skills` has checked out, as it is. The skills aren't loaded in the orchestrator's session. Give each migration agent the path to `agent-skills/skills/migrate-to-cloudcannon/SKILL.md` and its site folder in the round, and tell it to follow that skill for its site. Migration agents work only inside their own site folder.

## Running a round

Rounds are graded automatically against known-good migrations, in a separate session that has the goldens. The orchestrator never grades. A person only tests by hand where grading can't decide yet: a site with no known-good migrations, a round used to calibrate the grader, or a run the grader flags.

1. Launch the orchestrator from this folder. Delegate the migrations to subagents, keeping the orchestrator free to answer them and to guide any hand testing.
2. Run one subagent per site in the round folder, and launch them all at once. Runs are blind: don't pass skills-work notes or memory to the agents. Use fresh subagents, not forks. A fresh subagent doesn't get the orchestrator's auto-memory, but a fork inherits its whole context. A subagent may spawn further subagents if the migration is big enough to need multiple context windows.

   When a subagent stops with a question, answer it with the subagent's recommended option. Ask the user instead when the question:
   - sets the environment: SSG, Node or dependency versions, or what CloudCannon builds with
   - would change something outside the site folder, such as a global install or upgrade
   - has no recommended option, or recommends going against the skill
   - would leave part of the site out of the migration
3. When every subagent has finished, tell the user the round is ready to grade, and list the round's site folders. Don't commit or push anything in them. The user grades them from the separate session.
4. Hand-test only the sites the user names: those the grader couldn't grade or flagged, or the whole round when it's a calibration round. For each one:
   - Start the CloudCannon dev server (`cloudcannon dev`) and the SSG's own dev server, so the user can check both the editor and the built site. Make testing as easy as possible for them.
   - Write the user's feedback to the round site's `FEEDBACK.md` as you go.
   - The user may want issues fixed. That isn't for the template's sake. It shows how far off the first migration attempt was, and how well the skills handle troubleshooting with a user. Send fixes and feedback to that site's migration subagent rather than making them yourself. Move on to the next site once the user is happy with the result.
   - Some behaviour only shows on the hosted site, because the dev server isn't told the SSG (for example, Hugo config files hidden as developer files). The user checks those by pushing the result to a hosted test site themselves.

   Results the user confirms as good get captured as known-good migrations, from the same separate session.
5. Offer to copy each site's `FEEDBACK.md` to a location the user chooses, either compiled into one file or kept separate. The user may prefer a fresh agent to review and compile the feedback, for a fresh set of eyes.
6. Delete any memory written during the round, so it can't leak into a future run.
7. Once the results are graded or captured and the feedback is copied, the user deletes the round folder, or asks the orchestrator to.

## Adding a site

1. Copy the template into `sites/<ssg>/<site>/` without its `.git`, `node_modules` or build output.
2. Check it installs and builds as-is, with no CloudCannon changes. It must build the same way twice, so a site whose output varies between builds gets the smallest fix that makes it deterministic, recorded in its `local_changes` field in `sites.yml`.
3. Add its `sites.yml` entry, including the upstream URL, commit and licence.
4. Open a pull request. Only add a site whose licence allows redistribution, and that covers something the other sites don't.

A new SSG needs at least two sites, one of them Bookshop if a Bookshop template exists for it. It joins rounds once `agent-skills` has a matching `migrate-to-cloudcannon/<ssg>/`.
