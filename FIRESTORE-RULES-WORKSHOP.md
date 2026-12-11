# Workshop landing page: Firestore rules (publish once)

The workshop page (workshop.nishlabcreations.online) saves each registration in a new collection, `workshopLeads`, without a login.
Until these rules are published, the page cannot save registrations and shows its WhatsApp fallback.

## How to publish

1. Firebase console → project **nishlab-lms** → **Firestore Database** → **Rules**.
2. Inside the existing `match /databases/{database}/documents { … }` block, paste the block below. Do not remove the existing rules.
3. Click **Publish**.

```
    // ===== Workshop landing page: public sign-up, admin-only read =====
    match /workshopLeads/{phone} {
      // Anyone can register once per number. The document id is the normalised phone number; a second try is refused (no update rule),
      // which the page treats as "already registered".
      allow create: if phone.matches('^[0-9]{11,15}$')
        && request.resource.data.keys().hasOnly(['name','phone','email','college','branch','year','exp','consent','consentVersion','consentAt','synced','createdAt','utmSource','utmMedium','utmCampaign','utmContent','pageUrl'])
        && request.resource.data.phone == phone
        && request.resource.data.name is string && request.resource.data.name.size() >= 2 && request.resource.data.name.size() <= 80
        && request.resource.data.email is string && request.resource.data.email.size() <= 120
        && request.resource.data.college is string && request.resource.data.college.size() <= 120
        && request.resource.data.consent == true
        && request.resource.data.synced == false
        && request.resource.data.createdAt == request.time;

      // Only the admin can read, mark as synced, or delete.
      allow read, update, delete: if request.auth != null
        && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role == 'admin';
    }
```

## What the CRM does with it

When the admin opens the CRM, new `workshopLeads` are turned into Leads (source "Workshop page", course "AutoCAD + SolidWorks Workshop (19–20 Dec)"), assigned to the least-loaded active counsellor. A number that is already a lead is not duplicated: the existing owner keeps it and a note is added to its history.
