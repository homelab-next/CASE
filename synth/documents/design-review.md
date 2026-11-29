# Design document: the customer file exchange (synthetic)

This is a synthetic design document of the fake company Acme, written for the review loops of the workbench. The system and its design
are invented; the design has flaws seeded in it for a review to find. It states what a design document states; nothing in it is a ground
truth.

## Purpose

The customer file exchange (files.acme.example) lets the company's customers upload contracts and invoices and lets staff download them.
It replaces sending files by email. It is expected to hold up to 50,000 files a year, some of them with customers' personal data.

## Components

- A web front end on two hosts, 203.0.113.10 and 203.0.113.11, on the public internet behind a load balancer at 203.0.113.5.
- An object store that keeps the files, in the company's cloud account.
- A metadata database that records each file's owner, name, upload time and who downloaded it.
- An administration interface for the support team, served by the same front end at files.acme.example/admin.
- A service account that the front end uses to read and write the object store, with a key stored in the front end's configuration file.

## Data flows

A customer signs in with an emailed one-time link, uploads a file over TLS, and the front end writes it to the object store with the
service account's key. Staff sign in through the company's single sign-on and download files through the same front end. Files are
encrypted at rest by the object store's default encryption. Files are kept for seven years.

## Security decisions

- Customers sign in by one-time link only: no password, so none to lose.
- The administration interface is on the public front end so that the support team can work from home.
- The service account may read, write and delete every object in the store, so that the front end needs one key only.
- The service account's key does not expire.
- Uploaded files are not scanned for malware; staff are told to be careful.
- Downloads are logged in the metadata database, which the support team can edit through the administration interface.

## What the team asks

The team asks for approval to build, and to go live within the quarter.
