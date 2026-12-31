# Administrator-selected grading targets

In **Grading exams**, schedule or open an exam for the student's dojo. Administrators responsible for that dojo can select any active student, then choose a higher target belt from the student's organization belt system. A target can skip an intermediate belt. Students without a current belt can use the organization's applicable program or general belt system.

**Mark the selected target belt syllabus completed** is checked by default. **Complete syllabus & assign** records every item in the selected published syllabus as ready, including optional items and inherited sections, and registers the student in one transaction. Existing ready assessments retain their assessor, date and notes. Existing coaching notes remain available. The audit log identifies the administrator, target, pinned syllabus version and changed items.

Attendance requirements, outstanding grading fee checks and duplicate registration checks still apply. A failed assignment leaves no new completion records. A target needs a published syllabus with required items; the application does not invent missing syllabus requirements. Students who already started a syllabus remain on their pinned version until explicitly migrated through the existing syllabus controls.

The selected registration target drives the student's syllabus panel, portal and readiness report. Selecting a belt does not change the awarded/current belt. Once the candidate has appeared, passed and settled or received a waiver for the grading fee, **Award** promotes them and completes that syllabus assignment. The next configured belt becomes their new syllabus target. Award retries do not create duplicate promotions.

Administrators can change an active candidate's target before a result is recorded. This completes the newly selected syllabus and retains earlier assessments. Awarded or resulted candidates cannot be retargeted. Withdrawing a candidate or removing an unused registration retains their syllabus assessment history and returns the active syllabus target to the normal next belt.

Uncheck syllabus completion to use the existing readiness workflow: the student must already be ready for their current grading target. Instructors without administrative responsibility cannot bulk-complete a syllabus or choose a different target through this action.

Run `bun run tests/grading-target.integration.ts` against a local PostgreSQL administrator connection for disposable-database checks. Set `GRADING_HTTP_TEST=1` to also start an isolated development server and headless Chrome session for the full selection and save flow. No schema migration is needed for this feature.
