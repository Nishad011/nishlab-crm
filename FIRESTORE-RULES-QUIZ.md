# Quiz marks: Firestore rules (publish once)

The quiz saves each attempt in a new collection, `quizAttempts`. **Marks are only private if these rules are published.**
Until then, saving a quiz fails with a permissions error (nothing is exposed).

## How to publish

1. Firebase console → project **nishlab-lms** → **Firestore Database** → **Rules**.
2. Inside the existing `match /databases/{database}/documents { … }` block, paste the block below. Do not remove the existing rules.
3. Click **Publish**.

```
    // ===== Counsellor training quiz: marks =====
    match /quizAttempts/{attemptId} {
      // A person can only save an attempt as themselves, and `vis` must match their own profile.
      allow create: if request.auth != null
        && request.resource.data.uid == request.auth.uid
        && request.resource.data.vis == (get(/databases/$(database)/documents/users/$(request.auth.uid)).data.get('leadVisible', false) == true);

      // Read: your own attempts, OR admin (everyone), OR a team leader (only attempts flagged vis == true).
      allow read: if request.auth != null && (
        resource.data.uid == request.auth.uid
        || get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role == 'admin'
        || (resource.data.vis == true
            && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role == 'counsellor'
            && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.get('isLead', false) == true)
      );

      // Only the admin can change or delete an attempt (for example to reset a retake).
      allow update, delete: if request.auth != null
        && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role == 'admin';
    }
```

## Who sees what

| Person | Sees |
| --- | --- |
| Intern / Academic Counsellor | Only their own attempts |
| Team leader | Their own attempts, plus attempts of people marked **Academic Counsellor** on the Team page (the same `leadVisible` flag the Attendance page already uses) |
| Admin | Everyone |

A team leader's own marks have `vis = false`, so other leaders and interns cannot see them. The admin can.

## Good to know

- Scores are **recomputed from the question bank** every time they are shown. Only the chosen answers are stored, so a stored score cannot be edited.
- The correct answers ship inside `quiz-bank.js`, so a technical intern could read them from the browser. For training this is acceptable. If it ever becomes a hiring exam, move marking to a server function.
- If an intern shows no marks to the leader, open the **Team** page and set that person's job role to **Academic Counsellor**.
