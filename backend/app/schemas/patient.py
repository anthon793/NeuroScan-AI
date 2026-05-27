from pydantic import BaseModel, EmailStr


class EmergencyContact(BaseModel):
    name: str
    relation: str
    phone: str


class PatientRecord(BaseModel):
    id: str
    file_no: str
    first_name: str
    last_name: str
    date_of_birth: str
    age: int
    gender: str
    blood_type: str
    phone: str
    email: EmailStr | str
    address: str
    city: str
    emergency_contact: EmergencyContact
    height: str
    weight: str
    bmi: float
    allergies: list[str]
    chronic_conditions: list[str]
    medications: list[str]
    primary_physician: str
    registration_date: str
    last_visit: str
    status: str
    insurance_provider: str
    insurance_id: str
    mri_scans: int
    diagnosis: str
    notes: str


class CreatePatientRequest(BaseModel):
    first_name: str
    last_name: str
    date_of_birth: str
    gender: str
    blood_type: str
    phone: str
    email: EmailStr | str
    address: str
    city: str
    emergency_contact: EmergencyContact
    height: str
    weight: str
    allergies: list[str]
    chronic_conditions: list[str]
    medications: list[str]
    primary_physician: str
    insurance_provider: str
    insurance_id: str


class UpdatePatientRequest(BaseModel):
    first_name: str | None = None
    last_name: str | None = None
    date_of_birth: str | None = None
    gender: str | None = None
    blood_type: str | None = None
    phone: str | None = None
    email: EmailStr | str | None = None
    address: str | None = None
    city: str | None = None
    emergency_contact: EmergencyContact | None = None
    height: str | None = None
    weight: str | None = None
    allergies: list[str] | None = None
    chronic_conditions: list[str] | None = None
    medications: list[str] | None = None
    primary_physician: str | None = None
    insurance_provider: str | None = None
    insurance_id: str | None = None
    status: str | None = None
    diagnosis: str | None = None


class AddNoteRequest(BaseModel):
    content: str


class ClinicalNote(BaseModel):
    id: str
    patient_id: str
    content: str
    created_by: str
    created_at: str
