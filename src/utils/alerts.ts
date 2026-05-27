import Swal from 'sweetalert2';

export const showDeleteSuccessAlert = async (
  {
    title = 'Deleted',
    text,
  }: {
    title?: string;
    text: string;
  },
): Promise<void> => {
  await Swal.fire({
    toast: true,
    title: '',
    html: text || title,
    width: 380,
    padding: '0.95rem 1.15rem',
    position: 'top-end',
    showConfirmButton: false,
    showCloseButton: true,
    timer: 3400,
    timerProgressBar: true,
    customClass: {
      popup: 'swal-side-toast',
      htmlContainer: 'swal-side-toast-text',
      closeButton: 'swal-side-toast-close',
      timerProgressBar: 'swal-side-toast-progress',
    },
    didOpen: (toast) => {
      toast.addEventListener('mouseenter', Swal.stopTimer);
      toast.addEventListener('mouseleave', Swal.resumeTimer);
    },
  });
};
